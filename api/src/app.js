import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import multer from 'multer';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { pool, getStorageDirectory } from './db.js';
import { createOpaqueToken, hashPassword, hashToken, isValidEmail, normalizeEmail, verifyPassword } from './auth.js';
import { generateBidNumber, isOutstanding, isValidDate, quoteIsLate, suggestedDueDate, validatePlug } from './domain.js';
import { sendInvitationEmail, sendRfqEmail } from './mailer.js';
import { supplierMatchSummary } from './supplier-matching.js';

const app = express();
const appOrigin = process.env.APP_ORIGIN || process.env.CORS_ORIGIN || 'http://localhost:5173';
const defaultBufferDays = Number(process.env.QUOTE_DUE_BUFFER_DAYS ?? 2);
const trustProxyHops = process.env.TRUST_PROXY_HOPS;
if (!Number.isInteger(defaultBufferDays) || defaultBufferDays < 1 || defaultBufferDays > 30) {
  throw new Error('QUOTE_DUE_BUFFER_DAYS must be a whole number from 1 to 30.');
}
if (trustProxyHops !== undefined) {
  if (!/^\d+$/.test(trustProxyHops)) throw new Error('TRUST_PROXY_HOPS must be a non-negative integer.');
  app.set('trust proxy', Number(trustProxyHops));
}
const allowedTypes = new Map([
  ['application/pdf', '.pdf'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xlsx'],
  ['application/vnd.ms-excel', '.xls'],
  ['text/csv', '.csv'],
  ['image/jpeg', '.jpg'],
  ['image/png', '.png']
]);

app.use(cors({ origin: appOrigin, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});
app.use('/api', requireOrigin);

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function requireVersion(value) {
  const version = Number(value);
  if (!Number.isInteger(version) || version < 0) {
    throw httpError(400, 'A record version is required to prevent overwriting newer changes.');
  }
  return version;
}

const internalRoles = new Set([
  'OWNER_MANAGER',
  'LEAD_ESTIMATOR',
  'ESTIMATOR',
  'PROCUREMENT_COORDINATOR',
  'PROCUREMENT_MANAGER'
]);
const allRoles = new Set([...internalRoles, 'SUPPLIER']);
const bidEditors = ['OWNER_MANAGER', 'LEAD_ESTIMATOR'];
const requestEditors = ['OWNER_MANAGER', 'LEAD_ESTIMATOR', 'PROCUREMENT_COORDINATOR', 'PROCUREMENT_MANAGER'];
const followUpEditors = ['OWNER_MANAGER', 'LEAD_ESTIMATOR', 'PROCUREMENT_COORDINATOR', 'PROCUREMENT_MANAGER'];
const quoteEditors = ['OWNER_MANAGER', 'LEAD_ESTIMATOR', 'ESTIMATOR', 'PROCUREMENT_COORDINATOR'];
const dummyPasswordHash = await hashPassword('QuoteFlow invalid login sentinel');

function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `qf_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200${secure}`);
}

function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `qf_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`);
}

function sessionToken(req) {
  const cookie = req.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith('qf_session='));
  return cookie?.slice('qf_session='.length) || '';
}

async function findSession(req) {
  const token = sessionToken(req);
  if (!token) return null;
  const [rows] = await pool.execute(
    `SELECT u.id AS user_id, u.email, u.display_name, m.id AS membership_id, m.organization_id,
       m.role, m.supplier_id, COALESCE(m.supplier_profile_id, sup.supplier_profile_id) AS supplier_profile_id,
       o.name AS organization_name
     FROM auth_sessions sess
     JOIN memberships m ON m.id = sess.membership_id
     JOIN users u ON u.id = m.user_id
     JOIN organizations o ON o.id = m.organization_id
     LEFT JOIN suppliers sup ON sup.id = m.supplier_id
     WHERE sess.token_hash = ? AND sess.expires_at > CURRENT_TIMESTAMP AND u.active = TRUE`,
    [hashToken(token)]
  );
  return rows[0] || null;
}

async function createSession(res, membershipId) {
  const token = createOpaqueToken();
  await pool.execute(
    'INSERT INTO auth_sessions (membership_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 12 HOUR))',
    [membershipId, hashToken(token)]
  );
  setSessionCookie(res, token);
}

async function requireAuthentication(req, _res, next) {
  try {
    req.auth = await findSession(req);
    if (!req.auth) throw httpError(401, 'Sign in to continue.');
    next();
  } catch (error) {
    next(error);
  }
}

function requireRoles(...roles) {
  return (req, _res, next) => {
    if (!req.auth || !roles.includes(req.auth.role)) return next(httpError(403, 'Your account does not have permission to do that.'));
    next();
  };
}

function requireInternal(req, _res, next) {
  if (!req.auth || !internalRoles.has(req.auth.role)) return next(httpError(403, 'This workspace is for internal team members.'));
  next();
}

function requireOrigin(req, _res, next) {
  const origin = req.get('origin');
  if (origin && origin !== appOrigin) return next(httpError(403, 'Requests from this origin are not allowed.'));
  next();
}

async function findRequest(connection, id, lock = false, organizationId = null) {
  const [rows] = await connection.query(
    `SELECT qr.*, b.bid_deadline, s.company_name, s.contact_name, s.email, s.phone
     FROM quote_requests qr
     JOIN bids b ON b.id = qr.bid_id
     JOIN suppliers s ON s.id = qr.supplier_id
     WHERE qr.id = ? ${organizationId ? 'AND b.organization_id = ?' : ''} ${lock ? 'FOR UPDATE' : ''}`,
    organizationId ? [id, organizationId] : [id]
  );
  if (!rows[0]) throw httpError(404, 'Supplier request not found.');
  return rows[0];
}

async function findSupplierRequest(connection, id, lock, auth) {
  const isProfileAccount = Number(auth.supplier_profile_id) > 0;
  const [rows] = await connection.query(
    `SELECT qr.*, b.bid_deadline, s.company_name, s.contact_name, s.email, s.phone
     FROM quote_requests qr
     JOIN bids b ON b.id = qr.bid_id
     JOIN suppliers s ON s.id = qr.supplier_id
     WHERE qr.id = ? ${isProfileAccount ? 'AND s.supplier_profile_id = ?' : 'AND qr.supplier_id = ? AND b.organization_id = ?'}
     ${lock ? 'FOR UPDATE' : ''}`,
    isProfileAccount
      ? [id, auth.supplier_profile_id]
      : [id, auth.supplier_id, auth.organization_id]
  );
  if (!rows[0]) throw httpError(404, 'Supplier request not found.');
  return rows[0];
}

async function addActivity(connection, requestId, type, notes, fields = {}) {
  await connection.execute(
    `INSERT INTO activities
      (quote_request_id, type, outcome, notes, actor_name, promised_date, next_action, next_action_date, manager_review_flagged)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      requestId,
      type,
      fields.outcome || null,
      notes || null,
      fields.actor_name?.trim() || 'QuoteFlow',
      fields.promised_date || null,
      fields.next_action?.trim() || null,
      fields.next_action_date || null,
      Boolean(fields.manager_review_flagged)
    ]
  );
}

async function addBidEvent(connection, bidId, userId, type, details = {}) {
  await connection.execute(
    'INSERT INTO bid_events (bid_id, user_id, event_type, details_json) VALUES (?, ?, ?, ?)',
    [bidId, userId, type, JSON.stringify(details)]
  );
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function parseQuoteFields(body) {
  const { amount, currency = 'USD', taxes = 0, freight = 0, installation = 0, exclusions, delivery_terms: deliveryTerms, received_at: receivedAt } = body;
  for (const [label, value] of [['quote amount', amount], ['tax', taxes], ['freight', freight], ['installation', installation]]) {
    if (value === '' || value === undefined || !Number.isFinite(Number(value)) || Number(value) < 0) {
      throw httpError(400, `Enter a valid ${label}.`);
    }
  }
  if (!/^[A-Za-z]{3}$/.test(currency)) throw httpError(400, 'Currency must be a three-letter code.');
  const receivedDate = receivedAt || new Date().toISOString().slice(0, 19).replace('T', ' ');
  if (Number.isNaN(new Date(receivedDate).valueOf())) throw httpError(400, 'Enter a valid quote received date.');
  return {
    amount: Number(amount),
    currency: currency.toUpperCase(),
    taxes: Number(taxes),
    freight: Number(freight),
    installation: Number(installation),
    exclusions: exclusions?.trim() || null,
    deliveryTerms: deliveryTerms?.trim() || null,
    receivedDate
  };
}

app.get('/api/health', asyncRoute(async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok', database: 'connected' });
}));

app.get('/api/config', (_req, res) => {
  res.json({ quote_due_buffer_days: defaultBufferDays });
});

app.get('/api/auth/status', asyncRoute(async (_req, res) => {
  const [rows] = await pool.query('SELECT COUNT(*) AS membership_count FROM memberships');
  res.json({ needs_setup: Number(rows[0].membership_count) === 0 });
}));

app.get('/api/auth/me', asyncRoute(async (req, res) => {
  const auth = await findSession(req);
  if (!auth) throw httpError(401, 'Sign in to continue.');
  res.json({ user: auth });
}));

app.post('/api/auth/signup', asyncRoute(async (req, res) => {
  const { company_name: rawCompanyName, email: rawEmail, display_name: rawDisplayName, password } = req.body;
  const companyName = typeof rawCompanyName === 'string' ? rawCompanyName.trim() : '';
  const displayName = typeof rawDisplayName === 'string' ? rawDisplayName.trim() : '';
  const email = normalizeEmail(rawEmail);
  const signupRole = req.body.signup_role || 'OWNER_MANAGER';
  if (!companyName || companyName.length > 180) throw httpError(400, 'Enter a company name under 180 characters.');
  if (!displayName || displayName.length > 120) throw httpError(400, 'Enter your name under 120 characters.');
  if (!isValidEmail(email)) throw httpError(400, 'Enter a valid email address.');
  if (!['OWNER_MANAGER', 'LEAD_ESTIMATOR', 'SUPPLIER'].includes(signupRole)) {
    throw httpError(400, 'Choose Owner/Manager, Lead Estimator, or Supplier.');
  }
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
    throw httpError(400, 'Use a password between 12 and 256 characters.');
  }
  const serviceAreas = Array.isArray(req.body.service_areas)
    ? req.body.service_areas
    : String(req.body.service_areas || '').split(/\r?\n/);
  const normalizedAreas = [...new Set(serviceAreas.map((area) => String(area).trim()).filter(Boolean))];
  if (normalizedAreas.length > 50 || normalizedAreas.some((area) => area.length > 180)) {
    throw httpError(400, 'Enter up to 50 service areas, each under 180 characters.');
  }
  const applicableTaxRate = req.body.applicable_tax_rate === '' || req.body.applicable_tax_rate === undefined
    ? null
    : Number(req.body.applicable_tax_rate);
  if (applicableTaxRate !== null && (!Number.isFinite(applicableTaxRate) || applicableTaxRate < 0 || applicableTaxRate > 100)) {
    throw httpError(400, 'Applicable tax rate must be between 0 and 100 percent.');
  }
  const supplierDetails = {
    phone: String(req.body.phone || '').trim(),
    location_city: String(req.body.location_city || '').trim(),
    location_region: String(req.body.location_region || '').trim(),
    postal_code: String(req.body.postal_code || '').trim(),
    country_code: String(req.body.country_code || '').trim().toUpperCase()
  };
  if (supplierDetails.phone.length > 50 || supplierDetails.location_city.length > 120
    || supplierDetails.location_region.length > 120 || supplierDetails.postal_code.length > 24
    || (supplierDetails.country_code && !/^[A-Z]{2}$/.test(supplierDetails.country_code))) {
    throw httpError(400, 'Check your supplier contact and location details.');
  }

  const ipHash = hashToken(req.ip || 'unknown');
  const [attempts] = await pool.execute(
    `SELECT COUNT(*) AS count FROM signup_attempts
     WHERE ip_hash = ? AND attempted_at > DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 1 HOUR)`,
    [ipHash]
  );
  if (Number(attempts[0].count) >= 10) throw httpError(429, 'Too many account creation attempts. Try again later.');
  await pool.execute('INSERT INTO signup_attempts (ip_hash) VALUES (?)', [ipHash]);
  await pool.execute('DELETE FROM signup_attempts WHERE attempted_at < DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 7 DAY)');

  const passwordHash = await hashPassword(password);
  const connection = await pool.getConnection();
  let organizationId;
  let userId;
  let membershipId;
  let supplierProfileId = null;
  try {
    await connection.beginTransaction();
    const [existingUsers] = await connection.execute('SELECT id FROM users WHERE email = ? FOR UPDATE', [email]);
    if (existingUsers[0]) throw httpError(409, 'An account already uses this email address.');
    const accountType = signupRole === 'SUPPLIER' ? 'SUPPLIER' : 'CONTRACTOR';
    const [organization] = await connection.execute('INSERT INTO organizations (name, account_type) VALUES (?, ?)', [companyName, accountType]);
    organizationId = organization.insertId;
    const [user] = await connection.execute(
      'INSERT INTO users (email, display_name, password_hash) VALUES (?, ?, ?)',
      [email, displayName, passwordHash]
    );
    userId = user.insertId;
    if (signupRole === 'SUPPLIER') {
      const [profile] = await connection.execute(
        `INSERT INTO supplier_profiles
          (organization_id, contact_name, email, phone, location_city, location_region, postal_code,
           country_code, applicable_tax_rate)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [organizationId, displayName, email, supplierDetails.phone || null,
          supplierDetails.location_city || null, supplierDetails.location_region || null,
          supplierDetails.postal_code || null, supplierDetails.country_code || null, applicableTaxRate]
      );
      supplierProfileId = profile.insertId;
      for (const area of normalizedAreas) {
        await connection.execute(
          'INSERT INTO supplier_service_areas (supplier_profile_id, region_name) VALUES (?, ?)',
          [supplierProfileId, area]
        );
      }
    }
    const [membership] = signupRole === 'SUPPLIER'
      ? await connection.execute(
        "INSERT INTO memberships (organization_id, user_id, role, supplier_profile_id) VALUES (?, ?, 'SUPPLIER', ?)",
        [organizationId, userId, supplierProfileId]
      )
      : await connection.execute(
        'INSERT INTO memberships (organization_id, user_id, role) VALUES (?, ?, ?)',
        [organizationId, userId, signupRole]
      );
    membershipId = membership.insertId;
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') throw httpError(409, 'An account already uses this email address.');
    throw error;
  } finally {
    connection.release();
  }
  await createSession(res, membershipId);
  res.status(201).json({
    user: {
      user_id: userId,
      email,
      display_name: displayName,
      organization_id: organizationId,
      organization_name: companyName,
      role: signupRole,
      supplier_profile_id: supplierProfileId
    }
  });
}));

app.post('/api/auth/setup', asyncRoute(async (req, res) => {
  const { company_name: companyName, email: rawEmail, display_name: displayName, password } = req.body;
  const email = normalizeEmail(rawEmail);
  if (!companyName?.trim() || companyName.trim().length > 180) throw httpError(400, 'Enter a company name.');
  if (!displayName?.trim() || displayName.trim().length > 120) throw httpError(400, 'Enter your name.');
  if (!isValidEmail(email)) throw httpError(400, 'Enter a valid email address.');
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
    throw httpError(400, 'Use a password between 12 and 256 characters.');
  }
  if (process.env.NODE_ENV === 'production') {
    const supplied = req.get('x-setup-token') || '';
    const configured = process.env.BOOTSTRAP_TOKEN || '';
    if (!configured || !timingSafeEqual(Buffer.from(hashToken(supplied)), Buffer.from(hashToken(configured)))) {
      throw httpError(403, 'Initial organization setup is disabled or the setup token is invalid.');
    }
  }

  const connection = await pool.getConnection();
  let organizationId;
  let userId;
  let membershipId;
  try {
    const [lockRows] = await connection.query("SELECT GET_LOCK('quoteflow_initial_setup', 10) AS acquired");
    if (Number(lockRows[0].acquired) !== 1) throw httpError(503, 'Initial setup is busy. Retry in a moment.');
    await connection.beginTransaction();
    const [existingUsers] = await connection.query('SELECT COUNT(*) AS count FROM memberships');
    if (Number(existingUsers[0].count) > 0) throw httpError(409, 'QuoteFlow is already set up. Sign in instead.');
    const [organizations] = await connection.query('SELECT id FROM organizations ORDER BY id LIMIT 1 FOR UPDATE');
    if (organizations[0]) {
      organizationId = organizations[0].id;
      await connection.execute('UPDATE organizations SET name = ? WHERE id = ?', [companyName.trim(), organizationId]);
    } else {
      const [organization] = await connection.execute('INSERT INTO organizations (name) VALUES (?)', [companyName.trim()]);
      organizationId = organization.insertId;
    }
    const [emailExists] = await connection.execute('SELECT id FROM users WHERE email = ?', [email]);
    if (emailExists[0]) throw httpError(409, 'An account already uses this email address.');
    const passwordHash = await hashPassword(password);
    const [user] = await connection.execute(
      'INSERT INTO users (email, display_name, password_hash) VALUES (?, ?, ?)',
      [email, displayName.trim(), passwordHash]
    );
    userId = user.insertId;
    const [membership] = await connection.execute(
      "INSERT INTO memberships (organization_id, user_id, role) VALUES (?, ?, 'OWNER_MANAGER')",
      [organizationId, userId]
    );
    membershipId = membership.insertId;
    await connection.execute('UPDATE bids SET organization_id = ? WHERE organization_id IS NULL', [organizationId]);
    await connection.execute('UPDATE suppliers SET organization_id = ? WHERE organization_id IS NULL', [organizationId]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    await connection.query("SELECT RELEASE_LOCK('quoteflow_initial_setup')").catch(() => {});
    connection.release();
  }
  await createSession(res, membershipId);
  res.status(201).json({ user: { user_id: userId, email, display_name: displayName.trim(), organization_id: organizationId, role: 'OWNER_MANAGER' } });
}));

app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const email = normalizeEmail(req.body.email);
  const password = req.body.password;
  if (!isValidEmail(email) || typeof password !== 'string' || password.length > 256) {
    throw httpError(400, 'Enter a valid email and password.');
  }
  const emailHash = hashToken(email);
  const ipHash = hashToken(req.ip || 'unknown');
  const [attempts] = await pool.execute(
    `SELECT COUNT(*) AS count FROM login_attempts
     WHERE email_hash = ? AND ip_hash = ? AND attempted_at > DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE)`,
    [emailHash, ipHash]
  );
  if (Number(attempts[0].count) >= 10) throw httpError(429, 'Too many sign-in attempts. Wait 15 minutes and try again.');
  const [users] = await pool.execute('SELECT * FROM users WHERE email = ? AND active = TRUE', [email]);
  const user = users[0];
  const validPassword = await verifyPassword(password, user?.password_hash || dummyPasswordHash);
  if (!user || !validPassword) {
    await pool.execute('INSERT INTO login_attempts (email_hash, ip_hash) VALUES (?, ?)', [emailHash, ipHash]);
    throw httpError(401, 'Email or password is incorrect.');
  }
  await pool.execute('DELETE FROM login_attempts WHERE email_hash = ? AND ip_hash = ?', [emailHash, ipHash]);
  const [memberships] = await pool.execute(
    `SELECT m.id AS membership_id, m.organization_id, m.role, m.supplier_id,
       COALESCE(m.supplier_profile_id, sup.supplier_profile_id) AS supplier_profile_id,
       o.name AS organization_name
     FROM memberships m JOIN organizations o ON o.id = m.organization_id
     LEFT JOIN suppliers sup ON sup.id = m.supplier_id
     WHERE m.user_id = ? ORDER BY o.name`,
    [user.id]
  );
  if (!memberships.length) throw httpError(403, 'This account has no organization access. Ask an administrator to send an invitation.');
  const selectedOrganizationId = Number(req.body.organization_id) || null;
  if (memberships.length > 1 && !selectedOrganizationId) {
    return res.json({
      select_organization: true,
      organizations: memberships.map(({ organization_id, organization_name }) => ({ id: organization_id, name: organization_name }))
    });
  }
  const membership = selectedOrganizationId
    ? memberships.find((entry) => Number(entry.organization_id) === selectedOrganizationId)
    : memberships[0];
  if (!membership) throw httpError(403, 'This account does not belong to the selected organization.');
  await createSession(res, membership.membership_id);
  res.json({
    user: {
      user_id: user.id,
      email: user.email,
      display_name: user.display_name,
      organization_id: membership.organization_id,
      organization_name: membership.organization_name,
      role: membership.role,
      supplier_id: membership.supplier_id,
      supplier_profile_id: membership.supplier_profile_id
    }
  });
}));

app.post('/api/auth/logout', asyncRoute(async (req, res) => {
  const token = sessionToken(req);
  if (token) await pool.execute('DELETE FROM auth_sessions WHERE token_hash = ?', [hashToken(token)]);
  clearSessionCookie(res);
  res.json({ ok: true });
}));

app.get('/api/auth/invitations/:token', asyncRoute(async (req, res) => {
  const token = String(req.params.token || '');
  if (token.length < 32 || token.length > 128) throw httpError(400, 'Invitation link is invalid or expired.');
  const [rows] = await pool.execute(
    `SELECT i.email, i.display_name, i.role, o.name AS organization_name
     FROM invitations i JOIN organizations o ON o.id = i.organization_id
     WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.expires_at > CURRENT_TIMESTAMP`,
    [hashToken(token)]
  );
  if (!rows[0]) throw httpError(400, 'Invitation link is invalid or expired.');
  res.json({ invitation: rows[0] });
}));

app.post('/api/auth/accept-invitation', asyncRoute(async (req, res) => {
  const token = String(req.body.token || '');
  if (token.length < 32 || token.length > 128) throw httpError(400, 'Invitation link is invalid or expired.');
  const connection = await pool.getConnection();
  let membershipId;
  let acceptedUser;
  try {
    await connection.beginTransaction();
    const [invitations] = await connection.execute(
      `SELECT * FROM invitations
       WHERE token_hash = ? AND accepted_at IS NULL AND expires_at > CURRENT_TIMESTAMP
       FOR UPDATE`,
      [hashToken(token)]
    );
    const invitation = invitations[0];
    if (!invitation) throw httpError(400, 'Invitation link is invalid or expired.');
    const [users] = await connection.execute('SELECT * FROM users WHERE email = ? AND active = TRUE', [invitation.email]);
    let user = users[0];
    if (user) {
      const currentSession = await findSession(req);
      if (!currentSession || Number(currentSession.user_id) !== Number(user.id)) {
        throw httpError(409, 'This email already has an account. Sign in with that account, then open the invitation link again.');
      }
    } else {
      const password = req.body.password;
      const displayName = String(req.body.display_name || invitation.display_name).trim();
      if (!displayName || displayName.length > 120) throw httpError(400, 'Enter your name.');
      if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
        throw httpError(400, 'Use a password between 12 and 256 characters.');
      }
      const passwordHash = await hashPassword(password);
      const [createdUser] = await connection.execute(
        'INSERT INTO users (email, display_name, password_hash) VALUES (?, ?, ?)',
        [invitation.email, displayName, passwordHash]
      );
      user = { id: createdUser.insertId, email: invitation.email, display_name: displayName };
    }
    const [existingMembership] = await connection.execute(
      'SELECT id FROM memberships WHERE organization_id = ? AND user_id = ?',
      [invitation.organization_id, user.id]
    );
    if (existingMembership[0]) throw httpError(409, 'This account already has access to the organization.');
    if (invitation.role === 'SUPPLIER' && !invitation.supplier_id) throw httpError(400, 'Supplier invitation is missing its supplier account.');
    const [supplierRows] = invitation.role === 'SUPPLIER'
      ? await connection.execute('SELECT supplier_profile_id FROM suppliers WHERE id = ?', [invitation.supplier_id])
      : [[]];
    const supplierProfileId = supplierRows[0]?.supplier_profile_id || null;
    const [createdMembership] = await connection.execute(
      'INSERT INTO memberships (organization_id, user_id, role, supplier_id, supplier_profile_id) VALUES (?, ?, ?, ?, ?)',
      [invitation.organization_id, user.id, invitation.role, invitation.supplier_id, supplierProfileId]
    );
    membershipId = createdMembership.insertId;
    acceptedUser = {
      user_id: user.id,
      email: user.email,
      display_name: user.display_name,
      organization_id: invitation.organization_id,
      role: invitation.role,
      supplier_id: invitation.supplier_id,
      supplier_profile_id: supplierProfileId
    };
    await connection.execute('UPDATE invitations SET accepted_at = CURRENT_TIMESTAMP WHERE id = ?', [invitation.id]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await createSession(res, membershipId);
  res.status(201).json({ user: acceptedUser });
}));

app.use('/api', requireAuthentication);

app.post('/api/auth/invitations', requireRoles('OWNER_MANAGER'), asyncRoute(async (req, res) => {
  const email = normalizeEmail(req.body.email);
  const displayName = String(req.body.display_name || '').trim();
  const role = String(req.body.role || '');
  if (!isValidEmail(email)) throw httpError(400, 'Enter a valid invitation email.');
  if (!displayName || displayName.length > 120) throw httpError(400, 'Enter the invitee’s name.');
  if (!allRoles.has(role)) throw httpError(400, 'Choose a valid team or supplier role.');
  let supplierId = null;
  if (role === 'SUPPLIER') {
    supplierId = Number(req.body.supplier_id);
    if (!Number.isInteger(supplierId) || supplierId < 1) throw httpError(400, 'Select the supplier that will receive access.');
    const [suppliers] = await pool.execute(
      'SELECT id FROM suppliers WHERE id = ? AND organization_id = ?',
      [supplierId, req.auth.organization_id]
    );
    if (!suppliers[0]) throw httpError(404, 'Supplier not found in this organization.');
  }
  const [existingUsers] = await pool.execute('SELECT id FROM users WHERE email = ?', [email]);
  if (existingUsers[0]) {
    const [existingMembership] = await pool.execute(
      'SELECT id FROM memberships WHERE user_id = ? AND organization_id = ?',
      [existingUsers[0].id, req.auth.organization_id]
    );
    if (existingMembership[0]) throw httpError(409, 'This person already has an account in your organization.');
  }
  const token = createOpaqueToken();
  await pool.execute(
    `INSERT INTO invitations (organization_id, email, display_name, role, supplier_id, token_hash, expires_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 72 HOUR), ?)`,
    [req.auth.organization_id, email, displayName, role, supplierId, hashToken(token), req.auth.user_id]
  );
  const baseUrl = process.env.APP_BASE_URL || appOrigin;
  const inviteUrl = `${baseUrl.replace(/\/$/, '')}/?invite=${encodeURIComponent(token)}`;
  const emailResult = await sendInvitationEmail({
    email,
    displayName,
    organizationName: req.auth.organization_name,
    inviterName: req.auth.display_name,
    role,
    inviteUrl
  });
  const deliveryMessage = emailResult.status === 'sent'
    ? 'Invitation email sent.'
    : emailResult.status === 'failed'
      ? 'Email delivery failed. Share the invitation link manually.'
      : emailResult.status === 'disabled'
        ? 'Email delivery is disabled in this environment. Share the invitation link manually.'
      : 'Email is not configured. Share the invitation link manually.';
  res.status(201).json({
    invitation: {
      email,
      role,
      expires_in_hours: 72,
      delivery: emailResult.status,
      delivery_message: deliveryMessage,
      invite_url: inviteUrl
    }
  });
}));

app.get('/api/supplier/requests', requireRoles('SUPPLIER'), asyncRoute(async (req, res) => {
  const isProfileAccount = Number(req.auth.supplier_profile_id) > 0;
  const [requests] = await pool.execute(
    `SELECT qr.id, qr.bid_id, qr.rfq_batch_id, qr.package_name, qr.scope_description, qr.specification_reference,
       qr.quantity, qr.unit_of_measure, qr.delivery_location, qr.supplier_instructions, qr.not_applicable_json,
       qr.requested_due_date, qr.sent_at, qr.status, qr.version,
       b.project_name, b.bid_deadline, s.company_name
     FROM quote_requests qr
     JOIN bids b ON b.id = qr.bid_id
     JOIN suppliers s ON s.id = qr.supplier_id
     WHERE ${isProfileAccount ? 's.supplier_profile_id = ?' : 'qr.supplier_id = ? AND b.organization_id = ?'}
       AND qr.sent_at IS NOT NULL
     ORDER BY b.bid_deadline, qr.requested_due_date`,
    isProfileAccount ? [req.auth.supplier_profile_id] : [req.auth.supplier_id, req.auth.organization_id]
  );
  for (const request of requests) {
    request.not_applicable_reasons = typeof request.not_applicable_json === 'string'
      ? JSON.parse(request.not_applicable_json)
      : request.not_applicable_json || {};
    delete request.not_applicable_json;
  }
  const requestIds = requests.map((request) => request.id);
  let quotes = [];
  let attachments = [];
  if (requestIds.length) {
    const placeholders = requestIds.map(() => '?').join(',');
    [quotes] = await pool.query(
      `SELECT * FROM quotes WHERE quote_request_id IN (${placeholders}) ORDER BY received_at DESC, id DESC`,
      requestIds
    );
    [attachments] = await pool.query(
      `SELECT id, quote_request_id, original_name, mime_type, size_bytes, created_at FROM attachments
       WHERE quote_request_id IN (${placeholders}) ORDER BY created_at DESC, id DESC`,
      requestIds
    );
  }
  res.json({ requests, quotes, attachments });
}));

async function updateSupplierBatchStatus(req, res, status) {
  const batchId = Number(req.params.id);
  const isProfileAccount = Number(req.auth.supplier_profile_id) > 0;
  if (!Number.isInteger(batchId) || batchId < 1) throw httpError(404, 'Supplier RFQ not found.');
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [requests] = await connection.execute(
      `SELECT qr.id, qr.status, qr.version FROM quote_requests qr
       JOIN bids b ON b.id = qr.bid_id
      JOIN suppliers s ON s.id = qr.supplier_id
      WHERE qr.rfq_batch_id = ? AND ${isProfileAccount ? 's.supplier_profile_id = ?' : 'qr.supplier_id = ? AND b.organization_id = ?'}
         AND qr.sent_at IS NOT NULL
       FOR UPDATE`,
      isProfileAccount
       ? [batchId, req.auth.supplier_profile_id]
       : [batchId, req.auth.supplier_id, req.auth.organization_id]
    );
    if (!requests.length) throw httpError(404, 'Supplier RFQ not found.');
    const updatableStatuses = status === 'ACKNOWLEDGED'
      ? ['SENT']
      : ['SENT', 'ACKNOWLEDGED', 'PROMISED', 'PARTIAL'];
    const updates = requests.filter((request) => updatableStatuses.includes(request.status));
    if (!updates.length) throw httpError(409, 'This supplier RFQ is already closed or acknowledged.');
    for (const request of updates) {
      await connection.execute(
        'UPDATE quote_requests SET status = ?, version = version + 1 WHERE id = ? AND version = ?',
        [status, request.id, request.version]
      );
      await addActivity(connection, request.id, 'STATUS', `Supplier ${status === 'ACKNOWLEDGED' ? 'acknowledged the RFQ' : 'declined the RFQ'}.`, {
        actor_name: req.auth.display_name
      });
    }
    await connection.commit();
    res.json({ status, updated_count: updates.length });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

app.post('/api/supplier/rfqs/:id/acknowledge', requireRoles('SUPPLIER'), asyncRoute(async (req, res) => {
  await updateSupplierBatchStatus(req, res, 'ACKNOWLEDGED');
}));

app.post('/api/supplier/rfqs/:id/decline', requireRoles('SUPPLIER'), asyncRoute(async (req, res) => {
  await updateSupplierBatchStatus(req, res, 'DECLINED');
}));

async function updateSupplierStatus(req, res, status) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const request = await findSupplierRequest(connection, req.params.id, true, req.auth);
    if (!request.sent_at) throw httpError(404, 'Supplier request not found.');
    if (request.status === 'RECEIVED' || request.status === 'DECLINED') {
      throw httpError(409, 'This supplier request is already closed.');
    }
    if (status === 'ACKNOWLEDGED' && !['SENT', 'ACKNOWLEDGED'].includes(request.status)) {
      throw httpError(409, 'This request status has already changed. Refresh your request list.');
    }
    if (request.status !== status) {
      await connection.execute(
        'UPDATE quote_requests SET status = ?, version = version + 1 WHERE id = ? AND version = ?',
        [status, req.params.id, request.version]
      );
      await addActivity(connection, req.params.id, 'STATUS', `Supplier ${status === 'ACKNOWLEDGED' ? 'acknowledged the RFQ' : 'declined the RFQ'}.`, {
        actor_name: req.auth.display_name,
        outcome: status === 'DECLINED' ? String(req.body.reason || '').trim().slice(0, 500) || null : null
      });
    }
    await connection.commit();
    res.json({ status });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

app.post('/api/supplier/requests/:id/acknowledge', requireRoles('SUPPLIER'), asyncRoute(async (req, res) => {
  await updateSupplierStatus(req, res, 'ACKNOWLEDGED');
}));

app.post('/api/supplier/requests/:id/decline', requireRoles('SUPPLIER'), asyncRoute(async (req, res) => {
  await updateSupplierStatus(req, res, 'DECLINED');
}));

app.post('/api/supplier/requests/:id/quote', requireRoles('SUPPLIER'), asyncRoute(async (req, res) => {
  const version = requireVersion(req.body.version);
  const quote = parseQuoteFields(req.body);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const request = await findSupplierRequest(connection, req.params.id, true, req.auth);
    if (!request.sent_at) throw httpError(404, 'Supplier request not found.');
    if (request.status === 'DECLINED') throw httpError(409, 'A declined request cannot receive a quotation.');
    if (Number(request.version) !== version) throw httpError(409, 'This request changed elsewhere. Refresh and retry.');
    await connection.execute(
      `UPDATE quotes SET approval_status = 'SUPERSEDED', version = version + 1
       WHERE quote_request_id = ? AND approval_status IN ('PENDING', 'APPROVED', 'REJECTED')`,
      [req.params.id]
    );
    const [result] = await connection.execute(
      `INSERT INTO quotes
        (quote_request_id, amount, currency, taxes, freight, installation, exclusions, delivery_terms, source, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Supplier portal', ?)`,
      [req.params.id, quote.amount, quote.currency, quote.taxes, quote.freight, quote.installation,
        quote.exclusions, quote.deliveryTerms, quote.receivedDate]
    );
    await connection.execute(
      'UPDATE quote_requests SET status = ?, next_action = NULL, next_action_date = NULL, version = version + 1 WHERE id = ? AND version = ?',
      ['RECEIVED', req.params.id, version]
    );
    await connection.execute(
      `UPDATE plug_estimates SET status = 'REPLACED', replacement_quote_id = ?,
        variance = ? - amount, replaced_at = CURRENT_TIMESTAMP
       WHERE quote_request_id = ? AND status = 'ACTIVE'`,
      [result.insertId, quote.amount + quote.taxes + quote.freight + quote.installation, req.params.id]
    );
    await addActivity(connection, req.params.id, 'QUOTE', 'Supplier submitted a quotation through the supplier portal.', {
      actor_name: req.auth.display_name
    });
    await connection.commit();
    const [quoteRows] = await pool.execute('SELECT * FROM quotes WHERE id = ?', [result.insertId]);
    res.status(201).json({
      quote: { ...quoteRows[0], is_late: quoteIsLate(quoteRows[0].received_at, request.requested_due_date) },
      status: 'RECEIVED'
    });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.get('/api/bids', requireInternal, asyncRoute(async (req, res) => {
  const organizationId = req.auth.organization_id;
  const status = req.query.status || 'ACTIVE';
  if (!['ACTIVE', 'ARCHIVED'].includes(status)) throw httpError(400, 'Choose active or archived projects.');
  const [bids] = await pool.execute(
    `SELECT b.*,
       COUNT(qr.id) AS request_count,
       SUM(qr.status = 'RECEIVED') AS received_count,
       SUM(qr.status IN ('NOT_SENT','SENT','ACKNOWLEDGED','PROMISED','PARTIAL')) AS outstanding_count,
       SUM(qr.critical = 1 AND qr.status IN ('NOT_SENT','SENT','ACKNOWLEDGED','PROMISED','PARTIAL')) AS critical_count,
       SUM(qr.status IN ('NOT_SENT','SENT','ACKNOWLEDGED','PROMISED','PARTIAL') AND qr.requested_due_date < CURDATE()) AS overdue_count,
       (SELECT COUNT(*) FROM plug_estimates pe
         JOIN quote_requests pr ON pr.id = pe.quote_request_id
         WHERE pr.bid_id = b.id AND pe.status = 'ACTIVE') AS active_plug_count
     FROM bids b
     LEFT JOIN quote_requests qr ON qr.bid_id = b.id
     WHERE b.status = ? AND b.organization_id = ?
     GROUP BY b.id
     ORDER BY b.bid_deadline, b.created_at`,
    [status, organizationId]
  );
  res.json({ bids });
}));

app.post('/api/bids', requireRoles(...bidEditors), asyncRoute(async (req, res) => {
  const { project_name: projectName, project_location: projectLocation, bid_deadline: deadline, owner_name: ownerName } = req.body;
  if (typeof projectName !== 'string' || !projectName.trim()) throw httpError(400, 'Project name is required.');
  if (projectLocation !== undefined && typeof projectLocation !== 'string') throw httpError(400, 'Project location must be text.');
  if (projectLocation?.trim().length > 255) throw httpError(400, 'Project location must be under 255 characters.');
  if (projectName.trim().length > 180) throw httpError(400, 'Project name must be under 180 characters.');
  if (!isValidDate(deadline)) throw httpError(400, 'A valid bid submission deadline is required.');
  if (ownerName !== undefined && typeof ownerName !== 'string') throw httpError(400, 'Bid owner must be text.');
  if (!ownerName?.trim() && req.auth.role !== 'OWNER_MANAGER') throw httpError(400, 'Bid owner is required.');
  const bidNumber = generateBidNumber();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [result] = await connection.execute(
      'INSERT INTO bids (organization_id, bid_number, project_name, project_location, bid_deadline, owner_name) VALUES (?, ?, ?, ?, ?, ?)',
      [req.auth.organization_id, bidNumber, projectName.trim(), projectLocation?.trim() || null, deadline, ownerName?.trim() || req.auth.display_name]
    );
    await addBidEvent(connection, result.insertId, req.auth.user_id, 'CREATED', { bid_number: bidNumber });
    const [rows] = await connection.execute('SELECT * FROM bids WHERE id = ? AND organization_id = ?', [result.insertId, req.auth.organization_id]);
    await connection.commit();
    res.status(201).json({ bid: rows[0] });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.patch('/api/bids/:id', requireRoles(...bidEditors), asyncRoute(async (req, res) => {
  const version = requireVersion(req.body.version);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      'SELECT * FROM bids WHERE id = ? AND organization_id = ? FOR UPDATE',
      [req.params.id, req.auth.organization_id]
    );
    const bid = rows[0];
    if (!bid || bid.status !== 'ACTIVE') throw httpError(404, 'Active project not found.');
    if (Number(bid.version) !== version) throw httpError(409, 'This project changed elsewhere. Refresh and retry.');

    if (req.body.project_name !== undefined && typeof req.body.project_name !== 'string') {
      throw httpError(400, 'Project name must be text.');
    }
    if (req.body.owner_name !== undefined && typeof req.body.owner_name !== 'string') {
      throw httpError(400, 'Bid owner must be text.');
    }
    const projectName = req.body.project_name === undefined ? bid.project_name : req.body.project_name.trim();
    const ownerName = req.body.owner_name === undefined ? bid.owner_name : req.body.owner_name.trim();
    const projectLocation = req.body.project_location === undefined
      ? bid.project_location
      : typeof req.body.project_location === 'string' ? req.body.project_location.trim() || null : undefined;
    const deadline = req.body.bid_deadline === undefined ? bid.bid_deadline : req.body.bid_deadline;
    if (!projectName || projectName.length > 180) throw httpError(400, 'Enter a project name under 180 characters.');
    if (!ownerName || ownerName.length > 120) throw httpError(400, 'Enter a bid owner under 120 characters.');
    if (projectLocation === undefined || (projectLocation && projectLocation.length > 255)) {
      throw httpError(400, 'Project location must be text under 255 characters.');
    }
    if (!isValidDate(deadline)) throw httpError(400, 'A valid bid submission deadline is required.');
    if (deadline !== bid.bid_deadline) {
      const [requests] = await connection.execute(
        'SELECT COUNT(*) AS invalid_count FROM quote_requests WHERE bid_id = ? AND requested_due_date >= ?',
        [bid.id, deadline]
      );
      if (Number(requests[0].invalid_count)) {
        throw httpError(400, 'Supplier response deadlines must remain before the bid deadline.');
      }
    }

    await connection.execute(
      `UPDATE bids SET project_name = ?, project_location = ?, bid_deadline = ?, owner_name = ?,
       version = version + 1 WHERE id = ? AND version = ?`,
      [projectName, projectLocation, deadline, ownerName, req.params.id, version]
    );
    await addBidEvent(connection, bid.id, req.auth.user_id, 'UPDATED', {
      before: {
        project_name: bid.project_name,
        project_location: bid.project_location,
        bid_deadline: bid.bid_deadline,
        owner_name: bid.owner_name
      },
      after: {
        project_name: projectName,
        project_location: projectLocation,
        bid_deadline: deadline,
        owner_name: ownerName
      }
    });
    await connection.commit();
    const [updated] = await pool.execute('SELECT * FROM bids WHERE id = ? AND organization_id = ?', [bid.id, req.auth.organization_id]);
    res.json({ bid: updated[0] });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.post('/api/bids/:id/archive', requireRoles(...bidEditors), asyncRoute(async (req, res) => {
  const version = requireVersion(req.body.version);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      'SELECT id, status, version FROM bids WHERE id = ? AND organization_id = ? FOR UPDATE',
      [req.params.id, req.auth.organization_id]
    );
    const bid = rows[0];
    if (!bid) throw httpError(404, 'Project not found.');
    if (Number(bid.version) !== version) throw httpError(409, 'This project changed elsewhere. Refresh and retry.');
    if (bid.status !== 'ACTIVE') throw httpError(409, 'Only active projects can be archived.');
    await connection.execute('UPDATE bids SET status = ?, version = version + 1 WHERE id = ?', ['ARCHIVED', bid.id]);
    await addBidEvent(connection, bid.id, req.auth.user_id, 'ARCHIVED');
    await connection.commit();
    const [updated] = await pool.execute('SELECT * FROM bids WHERE id = ?', [bid.id]);
    res.json({ bid: updated[0] });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.post('/api/bids/:id/reopen', requireRoles(...bidEditors), asyncRoute(async (req, res) => {
  const version = requireVersion(req.body.version);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      'SELECT id, status, version FROM bids WHERE id = ? AND organization_id = ? FOR UPDATE',
      [req.params.id, req.auth.organization_id]
    );
    const bid = rows[0];
    if (!bid) throw httpError(404, 'Project not found.');
    if (Number(bid.version) !== version) throw httpError(409, 'This project changed elsewhere. Refresh and retry.');
    if (bid.status !== 'ARCHIVED') throw httpError(409, 'Only archived projects can be reopened.');
    await connection.execute('UPDATE bids SET status = ?, version = version + 1 WHERE id = ?', ['ACTIVE', bid.id]);
    await addBidEvent(connection, bid.id, req.auth.user_id, 'REOPENED');
    await connection.commit();
    const [updated] = await pool.execute('SELECT * FROM bids WHERE id = ?', [bid.id]);
    res.json({ bid: updated[0] });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.post('/api/bids/:id/duplicate', requireRoles(...bidEditors), asyncRoute(async (req, res) => {
  const projectName = typeof req.body.project_name === 'string' ? req.body.project_name.trim() : '';
  const ownerName = typeof req.body.owner_name === 'string' ? req.body.owner_name.trim() : '';
  const deadline = req.body.bid_deadline;
  if (!projectName || projectName.length > 180) throw httpError(400, 'Enter a project name under 180 characters.');
  if (!ownerName || ownerName.length > 120) throw httpError(400, 'Enter a bid owner under 120 characters.');
  if (!isValidDate(deadline)) throw httpError(400, 'A valid bid submission deadline is required.');

  const connection = await pool.getConnection();
  let newBidId;
  let copiedRequestCount = 0;
  try {
    await connection.beginTransaction();
    const [sources] = await connection.execute(
      'SELECT * FROM bids WHERE id = ? AND organization_id = ? FOR UPDATE',
      [req.params.id, req.auth.organization_id]
    );
    const source = sources[0];
    if (!source) throw httpError(404, 'Project not found.');
    const [sourceRequests] = await connection.execute(
      `SELECT supplier_id, package_name, scope_description, specification_reference, quantity,
        unit_of_measure, delivery_location, supplier_instructions, not_applicable_json, critical
       FROM quote_requests WHERE bid_id = ? ORDER BY id`,
      [source.id]
    );
    if (sourceRequests.length > 500) throw httpError(409, 'This project has too many response rows to duplicate in one operation.');
    const bidNumber = generateBidNumber();
    const [createdBid] = await connection.execute(
      `INSERT INTO bids
       (organization_id, bid_number, project_name, project_location, bid_deadline, owner_name)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [req.auth.organization_id, bidNumber, projectName, source.project_location, deadline, ownerName]
    );
    newBidId = createdBid.insertId;
    const requestedDueDate = suggestedDueDate(deadline, defaultBufferDays);
    for (const request of sourceRequests) {
      const [createdRequest] = await connection.execute(
        `INSERT INTO quote_requests
         (bid_id, supplier_id, package_name, scope_description, specification_reference, quantity,
          unit_of_measure, delivery_location, supplier_instructions, not_applicable_json, owner_name, requested_due_date, critical)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [newBidId, request.supplier_id, request.package_name, request.scope_description,
          request.specification_reference, request.quantity, request.unit_of_measure,
           request.delivery_location, request.supplier_instructions,
           request.not_applicable_json === null ? null : typeof request.not_applicable_json === 'string'
             ? request.not_applicable_json
             : JSON.stringify(request.not_applicable_json),
          ownerName, requestedDueDate, request.critical]
      );
      await addActivity(connection, createdRequest.insertId, 'STATUS', `Copied from project ${source.bid_number}; supplier response reset to not sent.`, {
        actor_name: req.auth.display_name
      });
      copiedRequestCount += 1;
    }
    await addBidEvent(connection, source.id, req.auth.user_id, 'DUPLICATED', {
      new_bid_number: bidNumber,
      new_project_name: projectName
    });
    await addBidEvent(connection, newBidId, req.auth.user_id, 'CREATED', {
      bid_number: bidNumber,
      copied_from: source.bid_number,
      copied_request_count: copiedRequestCount
    });
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') throw httpError(409, 'The copied project contains duplicate supplier/package records.');
    throw error;
  } finally {
    connection.release();
  }
  const [bids] = await pool.execute('SELECT * FROM bids WHERE id = ? AND organization_id = ?', [newBidId, req.auth.organization_id]);
  res.status(201).json({ bid: bids[0], copied_request_count: copiedRequestCount });
}));

app.get('/api/bids/:id/events', requireInternal, asyncRoute(async (req, res) => {
  const [bids] = await pool.execute(
    'SELECT id FROM bids WHERE id = ? AND organization_id = ?',
    [req.params.id, req.auth.organization_id]
  );
  if (!bids[0]) throw httpError(404, 'Project not found.');
  const [events] = await pool.execute(
    `SELECT e.id, e.event_type, e.details_json, e.created_at, u.display_name AS actor_name
     FROM bid_events e JOIN users u ON u.id = e.user_id
     WHERE e.bid_id = ? ORDER BY e.created_at DESC, e.id DESC`,
    [req.params.id]
  );
  res.json({ events });
}));

app.patch('/api/bids/:id/location', requireRoles(...bidEditors), asyncRoute(async (req, res) => {
  const projectLocation = req.body.project_location;
  if (typeof projectLocation !== 'string' || projectLocation.trim().length > 255) {
    throw httpError(400, 'Project location must be text under 255 characters.');
  }
  const [result] = await pool.execute(
    'UPDATE bids SET project_location = ?, version = version + 1 WHERE id = ? AND organization_id = ?',
    [projectLocation.trim() || null, req.params.id, req.auth.organization_id]
  );
  if (!result.affectedRows) throw httpError(404, 'Project not found.');
  const [bids] = await pool.execute(
    'SELECT * FROM bids WHERE id = ? AND organization_id = ?',
    [req.params.id, req.auth.organization_id]
  );
  res.json({ bid: bids[0] });
}));

app.get('/api/bids/:id/requests', requireInternal, asyncRoute(async (req, res) => {
  const [bids] = await pool.execute('SELECT * FROM bids WHERE id = ? AND organization_id = ?', [req.params.id, req.auth.organization_id]);
  if (!bids[0]) throw httpError(404, 'Bid not found.');

  const [requests] = await pool.execute(
    `SELECT qr.*, s.company_name, s.contact_name, s.email, s.phone,
       (SELECT a.created_at FROM activities a WHERE a.quote_request_id = qr.id ORDER BY a.created_at DESC, a.id DESC LIMIT 1) AS last_activity_at,
       (SELECT a.notes FROM activities a WHERE a.quote_request_id = qr.id ORDER BY a.created_at DESC, a.id DESC LIMIT 1) AS last_activity,
       (SELECT COUNT(*) FROM quotes q WHERE q.quote_request_id = qr.id) AS quote_count,
       (SELECT COUNT(*) FROM attachments at WHERE at.quote_request_id = qr.id) AS attachment_count
     FROM quote_requests qr
     JOIN bids b ON b.id = qr.bid_id
     JOIN suppliers s ON s.id = qr.supplier_id
     WHERE qr.bid_id = ? AND b.organization_id = ?
     ORDER BY qr.critical DESC, qr.requested_due_date, s.company_name`,
    [req.params.id, req.auth.organization_id]
  );
  const requestIds = requests.map((request) => request.id);
  let quotes = [];
  let plugs = [];
  let activities = [];
  let attachments = [];
  if (requestIds.length) {
    const placeholders = requestIds.map(() => '?').join(',');
    [quotes] = await pool.query(
      `SELECT * FROM quotes WHERE quote_request_id IN (${placeholders}) ORDER BY received_at DESC, id DESC`,
      requestIds
    );
    [plugs] = await pool.query(
      `SELECT * FROM plug_estimates WHERE quote_request_id IN (${placeholders}) ORDER BY created_at DESC, id DESC`,
      requestIds
    );
    [activities] = await pool.query(
      `SELECT * FROM activities WHERE quote_request_id IN (${placeholders}) ORDER BY created_at DESC, id DESC`,
      requestIds
    );
    [attachments] = await pool.query(
      `SELECT id, quote_request_id, original_name, mime_type, size_bytes, created_at FROM attachments
       WHERE quote_request_id IN (${placeholders}) ORDER BY created_at DESC, id DESC`,
      requestIds
    );
  }

  for (const quote of quotes) {
    const request = requests.find((entry) => entry.id === quote.quote_request_id);
    quote.is_late = quoteIsLate(quote.received_at, request.requested_due_date);
  }
  res.json({ bid: bids[0], requests, quotes, plugs, activities, attachments });
}));

async function loadApprovedReport(bidId, organizationId) {
  const [bids] = await pool.execute(
    'SELECT * FROM bids WHERE id = ? AND organization_id = ?',
    [bidId, organizationId]
  );
  if (!bids[0]) throw httpError(404, 'Project not found.');
  const [readiness] = await pool.execute(
    `SELECT COUNT(DISTINCT qr.package_name) AS package_count,
       COUNT(DISTINCT CASE WHEN q.approval_status = 'APPROVED' THEN qr.package_name END) AS approved_package_count
     FROM quote_requests qr
     LEFT JOIN quotes q ON q.quote_request_id = qr.id
     WHERE qr.bid_id = ?`,
    [bidId]
  );
  const packageCount = Number(readiness[0].package_count);
  const approvedPackageCount = Number(readiness[0].approved_package_count);
  if (!packageCount) throw httpError(409, 'Add at least one RFQ item before generating a report.');
  if (approvedPackageCount !== packageCount) {
    throw httpError(409, `Report unavailable: ${approvedPackageCount} of ${packageCount} project items have an approved quotation.`);
  }
  const [quotes] = await pool.execute(
    `SELECT q.id AS quote_id, q.amount, q.currency, q.taxes, q.freight, q.installation,
       q.exclusions, q.delivery_terms, q.received_at, q.reviewed_at, reviewer.display_name AS approved_by,
       qr.package_name, qr.specification_reference, qr.quantity, qr.unit_of_measure,
       s.company_name AS supplier_name
     FROM quotes q
     JOIN quote_requests qr ON qr.id = q.quote_request_id
     JOIN suppliers s ON s.id = qr.supplier_id
     LEFT JOIN users reviewer ON reviewer.id = q.reviewed_by_user_id
     WHERE qr.bid_id = ? AND q.approval_status = 'APPROVED'
     ORDER BY qr.package_name, s.company_name, q.amount`,
    [bidId]
  );
  return { bid: bids[0], package_count: packageCount, items: quotes };
}

function csvCell(value) {
  const text = String(value ?? '');
  const safeText = /^[\t\r ]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replaceAll('"', '""')}"`;
}

function pdfText(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '?')
    .replaceAll('\\', '\\\\')
    .replaceAll('(', '\\(')
    .replaceAll(')', '\\)');
}

function createPdf(lines) {
  const pageLines = [];
  for (let index = 0; index < lines.length; index += 48) pageLines.push(lines.slice(index, index + 48));
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  const pageIds = [];
  for (const linesOnPage of pageLines) {
    const pageId = objects.length + 1;
    const contentId = pageId + 1;
    pageIds.push(pageId);
    objects.push('');
    const text = linesOnPage.map((line, index) =>
      `${index === 0 ? 'BT /F1 10 Tf 50 750 Td 14 TL' : 'T*'} (${pdfText(line)}) Tj`
    ).join('\n') + '\nET';
    const length = Buffer.byteLength(text, 'ascii');
    objects.push(`<< /Length ${length} >>\nstream\n${text}endstream`);
    objects[pageId - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`;
  }
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  let document = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(document, 'ascii'));
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(document, 'ascii');
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) document += `${String(offset).padStart(10, '0')} 00000 n \n`;
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(document, 'ascii');
}

app.get('/api/bids/:id/report', requireInternal, asyncRoute(async (req, res) => {
  const bidId = Number(req.params.id);
  if (!Number.isInteger(bidId) || bidId < 1) throw httpError(404, 'Project not found.');
  res.json(await loadApprovedReport(bidId, req.auth.organization_id));
}));

app.get('/api/bids/:id/report.csv', requireInternal, asyncRoute(async (req, res) => {
  const bidId = Number(req.params.id);
  if (!Number.isInteger(bidId) || bidId < 1) throw httpError(404, 'Project not found.');
  const report = await loadApprovedReport(bidId, req.auth.organization_id);
  const header = ['Project', 'Bid number', 'Package', 'Specification', 'Quantity', 'Unit', 'Supplier', 'Amount', 'Tax', 'Freight', 'Installation', 'Total', 'Currency', 'Delivery terms', 'Exclusions', 'Approved by', 'Approved at'];
  const rows = report.items.map((item) => [
    report.bid.project_name, report.bid.bid_number, item.package_name, item.specification_reference,
    item.quantity, item.unit_of_measure, item.supplier_name, item.amount, item.taxes, item.freight,
    item.installation, Number(item.amount) + Number(item.taxes) + Number(item.freight) + Number(item.installation),
    item.currency, item.delivery_terms, item.exclusions, item.approved_by, item.reviewed_at
  ]);
  const csv = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${report.bid.bid_number}-approved-quotes.csv"`);
  res.send(`\uFEFF${csv}`);
}));

app.get('/api/bids/:id/report.pdf', requireInternal, asyncRoute(async (req, res) => {
  const bidId = Number(req.params.id);
  if (!Number.isInteger(bidId) || bidId < 1) throw httpError(404, 'Project not found.');
  const report = await loadApprovedReport(bidId, req.auth.organization_id);
  const lines = [
    'QUOTEFLOW - APPROVED QUOTATION REPORT',
    `Project: ${report.bid.project_name}`,
    `Bid: ${report.bid.bid_number}`,
    `Generated: ${new Date().toISOString().slice(0, 10)}`,
    `Approved project items: ${report.package_count}`,
    ''
  ];
  for (const item of report.items) {
    const total = Number(item.amount) + Number(item.taxes) + Number(item.freight) + Number(item.installation);
    lines.push(`${item.package_name} | ${item.supplier_name}`);
    lines.push(`${item.currency} ${Number(item.amount).toFixed(2)} + tax ${Number(item.taxes).toFixed(2)} + freight ${Number(item.freight).toFixed(2)} + installation ${Number(item.installation).toFixed(2)} = ${total.toFixed(2)}`);
    if (item.specification_reference || item.quantity) lines.push(`Reference: ${item.specification_reference || '-'} | Quantity: ${item.quantity ?? '-'} ${item.unit_of_measure || ''}`);
    if (item.delivery_terms) lines.push(`Delivery: ${item.delivery_terms}`);
    if (item.exclusions) lines.push(`Exclusions: ${item.exclusions}`);
    lines.push(`Approved by ${item.approved_by || 'team member'} on ${item.reviewed_at || '-'}`);
    lines.push('');
  }
  const document = createPdf(lines);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${report.bid.bid_number}-approved-quotes.pdf"`);
  res.send(document);
}));

app.post('/api/requests', requireRoles(...requestEditors), asyncRoute(async (req, res) => {
  const {
    bid_id: bidId,
    supplier_id: supplierId,
    supplier_name: supplierName,
    contact_name: contactName,
    email,
    phone,
    package_name: packageName,
    scope_description: scopeDescription,
    specification_reference: specificationReference,
    quantity,
    unit_of_measure: unitOfMeasure,
    delivery_location: deliveryLocation,
    supplier_instructions: supplierInstructions,
    owner_name: ownerName,
    requested_due_date: requestedDueDate,
    critical = false,
    sent = false
  } = req.body;
  if (!bidId || !packageName?.trim() || !ownerName?.trim()) {
    throw httpError(400, 'Bid, package and accountable owner are required.');
  }
  for (const [label, value] of [['scope description', scopeDescription], ['supplier instructions', supplierInstructions],
    ['specification reference', specificationReference], ['unit of measure', unitOfMeasure], ['delivery location', deliveryLocation]]) {
    if (value !== undefined && value !== null && typeof value !== 'string') throw httpError(400, `${label} must be text.`);
  }
  if (scopeDescription && scopeDescription.length > 20000) throw httpError(400, 'Scope description must be under 20,000 characters.');
  if (supplierInstructions && supplierInstructions.length > 20000) throw httpError(400, 'Supplier instructions must be under 20,000 characters.');
  if (specificationReference && specificationReference.length > 180) throw httpError(400, 'Specification reference must be under 180 characters.');
  if (unitOfMeasure && unitOfMeasure.length > 50) throw httpError(400, 'Unit of measure must be under 50 characters.');
  if (deliveryLocation && deliveryLocation.length > 255) throw httpError(400, 'Delivery location must be under 255 characters.');
  if (quantity !== undefined && quantity !== '' && (!Number.isFinite(Number(quantity)) || Number(quantity) < 0)) {
    throw httpError(400, 'Quantity must be a non-negative number.');
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [bids] = await connection.execute('SELECT * FROM bids WHERE id = ? AND organization_id = ? FOR UPDATE', [bidId, req.auth.organization_id]);
    if (!bids[0] || bids[0].status !== 'ACTIVE') throw httpError(404, 'Active bid not found.');
    const dueDate = requestedDueDate || suggestedDueDate(bids[0].bid_deadline, defaultBufferDays);
    if (!isValidDate(dueDate)) throw httpError(400, 'A valid supplier response deadline is required.');
    if (dueDate >= bids[0].bid_deadline) throw httpError(400, 'Supplier response deadline must be before the bid deadline.');

    let resolvedSupplierId = Number(supplierId) || null;
    if (resolvedSupplierId) {
      const [suppliers] = await connection.execute('SELECT id FROM suppliers WHERE id = ? AND organization_id = ?', [resolvedSupplierId, req.auth.organization_id]);
      if (!suppliers[0]) throw httpError(400, 'Selected supplier was not found.');
    } else {
      if (!supplierName?.trim()) throw httpError(400, 'Supplier name is required.');
      const [existing] = await connection.execute(
        'SELECT id FROM suppliers WHERE company_name = ? AND organization_id = ?',
        [supplierName.trim(), req.auth.organization_id]
      );
      if (existing[0]) {
        resolvedSupplierId = existing[0].id;
      } else {
        const [supplierResult] = await connection.execute(
          'INSERT INTO suppliers (organization_id, company_name, contact_name, email, phone) VALUES (?, ?, ?, ?, ?)',
          [req.auth.organization_id, supplierName.trim(), contactName?.trim() || null, email?.trim() || null, phone?.trim() || null]
        );
        resolvedSupplierId = supplierResult.insertId;
      }
    }

    const status = sent ? 'SENT' : 'NOT_SENT';
    const [duplicate] = await connection.execute(
      'SELECT id FROM quote_requests WHERE bid_id = ? AND supplier_id = ? AND package_name = ?',
      [bidId, resolvedSupplierId, packageName.trim()]
    );
    if (duplicate[0]) throw httpError(409, 'This supplier already has a response record for that package.');
    const [result] = await connection.execute(
      `INSERT INTO quote_requests
        (bid_id, supplier_id, package_name, scope_description, specification_reference, quantity,
         unit_of_measure, delivery_location, supplier_instructions, owner_name, requested_due_date, sent_at, status, critical)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, IF(?, CURRENT_TIMESTAMP, NULL), ?, ?)`,
      [bidId, resolvedSupplierId, packageName.trim(), scopeDescription?.trim() || null,
        specificationReference?.trim() || null, quantity === '' || quantity === undefined ? null : Number(quantity),
        unitOfMeasure?.trim() || null, deliveryLocation?.trim() || null, supplierInstructions?.trim() || null,
        ownerName.trim(), dueDate, Boolean(sent), status, Boolean(critical)]
    );
    await addActivity(connection, result.insertId, 'STATUS', 'Supplier/package response record created.');
    if (sent) await addActivity(connection, result.insertId, 'STATUS', 'RFQ marked as sent.');
    await connection.commit();
    const request = await findRequest(pool, result.insertId, false, req.auth.organization_id);
    res.status(201).json({ request });
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') throw httpError(409, 'That supplier/package record already exists.');
    throw error;
  } finally {
    connection.release();
  }
}));

function normalizeRfqItems(items, requireComplete = false) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 50) {
    throw httpError(400, 'Add between 1 and 50 RFQ items.');
  }
  const normalizedItems = items.map((item) => {
    const input = item && typeof item === 'object' && !Array.isArray(item) ? item : {};
    const fields = ['package_name', 'scope_description', 'specification_reference', 'unit_of_measure', 'delivery_location', 'supplier_instructions'];
    for (const field of fields) {
      if (input[field] !== undefined && input[field] !== null && typeof input[field] !== 'string') {
        throw httpError(400, `${field.replaceAll('_', ' ')} must be text.`);
      }
    }
    if (input.critical !== undefined && typeof input.critical !== 'boolean') {
      throw httpError(400, 'Critical item must be true or false.');
    }
    if (input.not_applicable !== undefined
      && (!input.not_applicable || typeof input.not_applicable !== 'object' || Array.isArray(input.not_applicable))) {
      throw httpError(400, 'Not-applicable reasons must be provided as field/reason pairs.');
    }
    const notApplicable = {};
    for (const [field, reason] of Object.entries(input.not_applicable || {})) {
      if (!['scope_description', 'specification_reference', 'quantity_and_unit', 'delivery_location', 'supplier_instructions'].includes(field)
        || typeof reason !== 'string' || reason.trim().length > 500) {
        throw httpError(400, 'Each not-applicable reason must be text under 500 characters.');
      }
      if (reason.trim()) notApplicable[field] = reason.trim();
    }
    const normalized = {
      package_name: String(input.package_name || '').trim(),
      scope_description: String(input.scope_description || '').trim(),
      specification_reference: String(input.specification_reference || '').trim(),
      quantity: input.quantity === '' || input.quantity === undefined || input.quantity === null ? null : Number(input.quantity),
      unit_of_measure: String(input.unit_of_measure || '').trim(),
      delivery_location: String(input.delivery_location || '').trim(),
      supplier_instructions: String(input.supplier_instructions || '').trim(),
      not_applicable: notApplicable,
      critical: Boolean(input.critical)
    };
    if (!normalized.package_name || normalized.package_name.length > 180) throw httpError(400, 'Every item needs a package name under 180 characters.');
    if (normalized.scope_description.length > 20000 || normalized.supplier_instructions.length > 20000) {
      throw httpError(400, 'Scope and supplier instructions must be under 20,000 characters.');
    }
    if (normalized.specification_reference.length > 180 || normalized.unit_of_measure.length > 50
      || normalized.delivery_location.length > 255) {
      throw httpError(400, 'Check the specification, unit and delivery field lengths.');
    }
    if (normalized.quantity !== null
      && (!Number.isFinite(normalized.quantity) || normalized.quantity < 0 || normalized.quantity > 99999999999.999)) {
      throw httpError(400, 'Quantity must be between 0 and 99,999,999,999.999.');
    }
    if (requireComplete) {
      const requiredDetails = [
        ['scope_description', normalized.scope_description, 'scope details'],
        ['specification_reference', normalized.specification_reference, 'a specification or drawing reference'],
        ['quantity_and_unit', normalized.quantity !== null && normalized.unit_of_measure, 'a quantity and unit of measure'],
        ['delivery_location', normalized.delivery_location, 'a delivery location'],
        ['supplier_instructions', normalized.supplier_instructions, 'commercial instructions for tax, freight and installation']
      ];
      for (const [field, value, label] of requiredDetails) {
        if (!value && !normalized.not_applicable[field]) {
          throw httpError(400, `Add ${label} or explain why it is not applicable.`);
        }
      }
    }
    return normalized;
  });
  const packageNames = normalizedItems.map((item) => item.package_name.toLowerCase());
  if (new Set(packageNames).size !== packageNames.length) throw httpError(400, 'Each item in an RFQ needs a unique package name.');
  return normalizedItems;
}

async function findMatchingSupplierProfiles(connection, projectLocation, requestItems) {
  const [profiles] = await connection.execute(
    `SELECT sp.*, o.name AS company_name
     FROM supplier_profiles sp
     JOIN organizations o ON o.id = sp.organization_id
     WHERE sp.is_discoverable = TRUE AND o.account_type = 'SUPPLIER'
     ORDER BY o.name`
  );
  if (!profiles.length) return [];
  const placeholders = profiles.map(() => '?').join(',');
  const profileIds = profiles.map((profile) => profile.id);
  const [catalogItems] = await connection.query(
    `SELECT supplier_profile_id, item_name, description
     FROM supplier_catalog_items WHERE supplier_profile_id IN (${placeholders})`,
    profileIds
  );
  const [serviceAreas] = await connection.query(
    `SELECT supplier_profile_id, region_name
     FROM supplier_service_areas WHERE supplier_profile_id IN (${placeholders})`,
    profileIds
  );
  return profiles.flatMap((profile) => {
    const items = catalogItems.filter((item) => Number(item.supplier_profile_id) === Number(profile.id));
    const areas = serviceAreas
      .filter((area) => Number(area.supplier_profile_id) === Number(profile.id))
      .map((area) => area.region_name);
    const summary = supplierMatchSummary(profile, items, areas, requestItems, projectLocation);
    return summary ? [{ ...profile, ...summary }] : [];
  });
}

async function getOrCreateOrganizationSupplier(connection, organizationId, profile) {
  const [existing] = await connection.execute(
    'SELECT * FROM suppliers WHERE organization_id = ? AND supplier_profile_id = ?',
    [organizationId, profile.id]
  );
  if (existing[0]) return existing[0];
  const [sameCompany] = await connection.execute(
    'SELECT * FROM suppliers WHERE organization_id = ? AND company_name = ?',
    [organizationId, profile.company_name]
  );
  if (sameCompany[0]) {
    if (sameCompany[0].supplier_profile_id && Number(sameCompany[0].supplier_profile_id) !== Number(profile.id)) {
      throw httpError(409, `${profile.company_name} is already linked to another supplier profile.`);
    }
    await connection.execute(
      'UPDATE suppliers SET supplier_profile_id = ?, contact_name = ?, email = ?, phone = ? WHERE id = ?',
      [profile.id, profile.contact_name, profile.email, profile.phone, sameCompany[0].id]
    );
    return { ...sameCompany[0], supplier_profile_id: profile.id, email: profile.email, phone: profile.phone, contact_name: profile.contact_name };
  }
  const [created] = await connection.execute(
    `INSERT INTO suppliers (organization_id, supplier_profile_id, company_name, contact_name, email, phone)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [organizationId, profile.id, profile.company_name, profile.contact_name, profile.email, profile.phone]
  );
  return {
    id: created.insertId,
    organization_id: organizationId,
    supplier_profile_id: profile.id,
    company_name: profile.company_name,
    contact_name: profile.contact_name,
    email: profile.email,
    phone: profile.phone
  };
}

app.post('/api/suppliers/match', requireRoles(...requestEditors), asyncRoute(async (req, res) => {
  const bidId = Number(req.body.bid_id);
  if (!Number.isInteger(bidId) || bidId < 1) throw httpError(400, 'Select an active project.');
  const items = normalizeRfqItems(req.body.items);
  const [bids] = await pool.execute(
    'SELECT project_location FROM bids WHERE id = ? AND organization_id = ? AND status = ?',
    [bidId, req.auth.organization_id, 'ACTIVE']
  );
  if (!bids[0]) throw httpError(404, 'Active project not found.');
  if (!bids[0].project_location) throw httpError(400, 'Add the project location before matching suppliers.');
  const matches = await findMatchingSupplierProfiles(pool, bids[0].project_location, items);
  res.json({
    project_location: bids[0].project_location,
    suppliers: matches.map((profile) => ({
      profile_id: profile.id,
      company_name: profile.company_name,
      email: profile.email,
      location_city: profile.location_city,
      location_region: profile.location_region,
      matched_item_count: profile.matched_item_count
    }))
  });
}));

app.post('/api/rfqs', requireRoles(...requestEditors), asyncRoute(async (req, res) => {
  const bidId = Number(req.body.bid_id);
  const ownerName = String(req.body.owner_name || '').trim();
  const requestedDueDate = req.body.requested_due_date;
  const selectionMode = req.body.selection_mode || 'MANUAL';
  if (!Number.isInteger(bidId) || bidId < 1) throw httpError(400, 'Select an active project.');
  if (!ownerName || ownerName.length > 120) throw httpError(400, 'Enter an accountable internal owner.');
  if (!['MANUAL', 'MATCHING'].includes(selectionMode)) throw httpError(400, 'Choose manual or automatic supplier matching.');
  if (!isValidDate(requestedDueDate)) throw httpError(400, 'A valid supplier response deadline is required.');
  const normalizedItems = normalizeRfqItems(req.body.items, true);
  let localSupplierIds = [];
  let supplierProfileIds = [];
  if (selectionMode === 'MANUAL') {
    if (Array.isArray(req.body.supplier_refs)) {
      for (const ref of req.body.supplier_refs) {
        const match = typeof ref === 'string' ? /^(local|profile):([1-9]\d*)$/.exec(ref) : null;
        if (!match) throw httpError(400, 'Choose valid supplier records.');
        (match[1] === 'local' ? localSupplierIds : supplierProfileIds).push(Number(match[2]));
      }
    } else {
      localSupplierIds = Array.isArray(req.body.supplier_ids) ? req.body.supplier_ids.map(Number) : [];
      supplierProfileIds = Array.isArray(req.body.supplier_profile_ids) ? req.body.supplier_profile_ids.map(Number) : [];
    }
    const allIds = [...localSupplierIds, ...supplierProfileIds];
    if (!allIds.length || allIds.length > 50
      || allIds.some((id) => !Number.isInteger(id) || id < 1)
      || new Set(allIds.map((id, index) => `${index < localSupplierIds.length ? 'local' : 'profile'}:${id}`)).size !== allIds.length) {
      throw httpError(400, 'Select between 1 and 50 unique suppliers.');
    }
  } else if (req.body.supplier_refs || req.body.supplier_ids || req.body.supplier_profile_ids) {
    throw httpError(400, 'Automatic matching does not accept a manual supplier list.');
  }

  const connection = await pool.getConnection();
  let batchId;
  let bid;
  let suppliers;
  let createdRequests = [];
  let supplierAccess = [];
  try {
    await connection.beginTransaction();
    const [bids] = await connection.execute(
      'SELECT * FROM bids WHERE id = ? AND organization_id = ? AND status = ? FOR UPDATE',
      [bidId, req.auth.organization_id, 'ACTIVE']
    );
    bid = bids[0];
    if (!bid) throw httpError(404, 'Active project not found.');
    if (requestedDueDate >= bid.bid_deadline) throw httpError(400, 'Supplier response deadline must be before the bid deadline.');
    if (selectionMode === 'MATCHING') {
      if (!bid.project_location) throw httpError(400, 'Add the project location before matching suppliers.');
      const matchedProfiles = await findMatchingSupplierProfiles(connection, bid.project_location, normalizedItems);
      if (!matchedProfiles.length) throw httpError(400, 'No discoverable supplier matches these RFQ items and service location.');
      if (matchedProfiles.length > 50) throw httpError(400, 'More than 50 suppliers match. Choose suppliers manually to narrow the distribution.');
      suppliers = [];
      for (const profile of matchedProfiles) {
        suppliers.push({
          ...await getOrCreateOrganizationSupplier(connection, req.auth.organization_id, profile),
          matched_item_count: profile.matched_item_count
        });
      }
    } else {
      const selectedSuppliers = [];
      if (localSupplierIds.length) {
        const placeholders = localSupplierIds.map(() => '?').join(',');
        const [rows] = await connection.query(
          `SELECT * FROM suppliers WHERE organization_id = ? AND id IN (${placeholders})`,
          [req.auth.organization_id, ...localSupplierIds]
        );
        if (rows.length !== localSupplierIds.length) throw httpError(400, 'One or more selected suppliers are not in this organization.');
        selectedSuppliers.push(...rows);
      }
      if (supplierProfileIds.length) {
        const placeholders = supplierProfileIds.map(() => '?').join(',');
        const [profiles] = await connection.query(
          `SELECT sp.*, o.name AS company_name FROM supplier_profiles sp
           JOIN organizations o ON o.id = sp.organization_id
           WHERE sp.is_discoverable = TRUE AND o.account_type = 'SUPPLIER'
             AND sp.id IN (${placeholders})`,
          supplierProfileIds
        );
        if (profiles.length !== supplierProfileIds.length) throw httpError(400, 'One or more supplier profiles are unavailable.');
        for (const profile of profiles) {
          selectedSuppliers.push(await getOrCreateOrganizationSupplier(connection, req.auth.organization_id, profile));
        }
      }
      const uniqueSuppliers = new Map(selectedSuppliers.map((supplier) => [Number(supplier.id), supplier]));
      if (uniqueSuppliers.size !== selectedSuppliers.length) throw httpError(400, 'Choose each supplier only once.');
      suppliers = [...uniqueSuppliers.values()];
    }
    if (suppliers.length < 1 || suppliers.length > 50 || normalizedItems.length * suppliers.length > 500) {
      throw httpError(400, 'Choose 1–50 suppliers and no more than 500 supplier/item combinations.');
    }
    if (suppliers.some((supplier) => !supplier.email || !isValidEmail(supplier.email))) {
      throw httpError(400, 'Add a valid email address to every selected supplier before sending an RFQ.');
    }
    for (const supplier of suppliers) {
      for (const item of normalizedItems) {
        const [duplicates] = await connection.execute(
          'SELECT id FROM quote_requests WHERE bid_id = ? AND supplier_id = ? AND package_name = ? LIMIT 1',
          [bidId, supplier.id, item.package_name]
        );
        if (duplicates[0]) throw httpError(409, `${supplier.company_name} already has a response record for ${item.package_name}.`);
      }
      if (supplier.supplier_profile_id) {
        supplierAccess.push({
          supplier_id: Number(supplier.id),
          email: supplier.email,
          portal_url: `${(process.env.APP_BASE_URL || appOrigin).replace(/\/$/, '')}/login`
        });
        continue;
      }
      const [existingMembership] = await connection.execute(
        `SELECT m.supplier_id FROM memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.organization_id = ? AND u.email = ? AND u.active = TRUE LIMIT 1`,
        [req.auth.organization_id, supplier.email]
      );
      if (existingMembership[0] && Number(existingMembership[0].supplier_id) !== Number(supplier.id)) {
        throw httpError(409, `${supplier.email} is already linked to a different supplier account in this organization.`);
      }
      if (!existingMembership[0]) {
        const token = createOpaqueToken();
        await connection.execute(
          `INSERT INTO invitations (organization_id, email, display_name, role, supplier_id, token_hash, expires_at, created_by)
           VALUES (?, ?, ?, 'SUPPLIER', ?, ?, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 72 HOUR), ?)`,
          [req.auth.organization_id, supplier.email, (supplier.contact_name || supplier.company_name).slice(0, 120), supplier.id, hashToken(token), req.auth.user_id]
        );
        supplierAccess.push({
          supplier_id: Number(supplier.id),
          email: supplier.email,
          portal_url: `${(process.env.APP_BASE_URL || appOrigin).replace(/\/$/, '')}/?invite=${encodeURIComponent(token)}`
        });
      } else {
        supplierAccess.push({
          supplier_id: Number(supplier.id),
          email: supplier.email,
          portal_url: `${(process.env.APP_BASE_URL || appOrigin).replace(/\/$/, '')}/login`
        });
      }
    }
    const [batch] = await connection.execute(
      'INSERT INTO rfq_batches (bid_id, created_by) VALUES (?, ?)',
      [bidId, req.auth.user_id]
    );
    batchId = batch.insertId;
    for (const supplier of suppliers) {
      for (const item of normalizedItems) {
        const [created] = await connection.execute(
          `INSERT INTO quote_requests
            (bid_id, rfq_batch_id, supplier_id, package_name, scope_description, specification_reference,
             quantity, unit_of_measure, delivery_location, supplier_instructions, not_applicable_json, owner_name,
             requested_due_date, status, critical)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NOT_SENT', ?)`,
          [bidId, batchId, supplier.id, item.package_name, item.scope_description || null,
            item.specification_reference || null, item.quantity, item.unit_of_measure || null,
            item.delivery_location || null, item.supplier_instructions || null,
            Object.keys(item.not_applicable).length ? JSON.stringify(item.not_applicable) : null,
            ownerName,
            requestedDueDate, item.critical]
        );
        createdRequests.push({ id: created.insertId, supplier_id: Number(supplier.id) });
      }
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  const deliveries = [];
  for (const supplier of suppliers) {
    const access = supplierAccess.find((entry) => entry.supplier_id === Number(supplier.id));
    const result = await sendRfqEmail({
      email: supplier.email,
      supplierName: supplier.contact_name || supplier.company_name,
      organizationName: req.auth.organization_name,
      projectName: bid.project_name,
      bidNumber: bid.bid_number,
      dueDate: requestedDueDate,
      items: normalizedItems,
      portalUrl: access.portal_url
    });
    if (result.status === 'sent') {
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const supplierRequestIds = createdRequests.filter((request) => request.supplier_id === Number(supplier.id));
        for (const request of supplierRequestIds) {
          await connection.execute(
            `UPDATE quote_requests SET status = 'SENT', sent_at = CURRENT_TIMESTAMP, version = version + 1
             WHERE id = ? AND status = 'NOT_SENT'`,
            [request.id]
          );
          await addActivity(connection, request.id, 'STATUS', 'RFQ email sent to supplier.', { actor_name: req.auth.display_name });
        }
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    }
    deliveries.push({
      supplier_id: Number(supplier.id),
      supplier_name: supplier.company_name,
      email: supplier.email,
      status: result.status,
      portal_url: access.portal_url
    });
  }
  res.status(201).json({
    rfq: { id: batchId, bid_id: bidId, item_count: normalizedItems.length, supplier_count: suppliers.length },
    deliveries
  });
}));

app.patch('/api/requests/:id/owner', requireRoles(...followUpEditors), asyncRoute(async (req, res) => {
  const version = requireVersion(req.body.version);
  const ownerName = req.body.owner_name?.trim();
  if (!ownerName) throw httpError(400, 'Assign a named internal owner.');
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const request = await findRequest(connection, req.params.id, true, req.auth.organization_id);
    if (request.version !== version) throw httpError(409, 'This request changed elsewhere. Refresh and retry.');
    if (request.owner_name === ownerName) throw httpError(400, 'Choose a different owner to reassign this request.');
    await connection.execute(
      'UPDATE quote_requests SET owner_name = ?, version = version + 1 WHERE id = ? AND version = ?',
      [ownerName, req.params.id, version]
    );
    await addActivity(connection, req.params.id, 'OWNER_CHANGE', `Owner reassigned from ${request.owner_name} to ${ownerName}.`, { actor_name: req.auth.display_name });
    await connection.commit();
    res.json({ request: await findRequest(pool, req.params.id, false, req.auth.organization_id) });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.patch('/api/requests/:id/status', requireRoles(...followUpEditors), asyncRoute(async (req, res) => {
  const { status } = req.body;
  const version = requireVersion(req.body.version);
  const statuses = ['NOT_SENT', 'SENT', 'ACKNOWLEDGED', 'PROMISED', 'PARTIAL', 'RECEIVED', 'DECLINED'];
  if (!statuses.includes(status) || status === 'RECEIVED') {
    throw httpError(400, 'Use the quotation form to record a received quote.');
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const request = await findRequest(connection, req.params.id, true, req.auth.organization_id);
    if (request.version !== version) throw httpError(409, 'This request changed elsewhere. Refresh and retry.');
    await connection.execute(
      'UPDATE quote_requests SET status = ?, version = version + 1 WHERE id = ? AND version = ?',
      [status, req.params.id, version]
    );
    await addActivity(connection, req.params.id, 'STATUS', `Status changed to ${status}.`, { actor_name: req.auth.display_name });
    await connection.commit();
    res.json({ request: await findRequest(pool, req.params.id, false, req.auth.organization_id) });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.post('/api/requests/:id/activities', requireRoles(...followUpEditors), asyncRoute(async (req, res) => {
  const version = requireVersion(req.body.version);
  const { type, outcome, notes, promised_date: promisedDate, next_action: nextAction, next_action_date: nextActionDate } = req.body;
  const completeTask = Boolean(req.body.complete_task);
  if (!['CALL', 'EMAIL', 'NOTE', 'MEETING', 'ESCALATION'].includes(type)) {
    throw httpError(400, 'Choose a call, email, note, meeting or escalation activity.');
  }
  if (!notes?.trim() && !completeTask) throw httpError(400, 'Add a note describing the outcome or follow-up.');
  if (promisedDate && !isValidDate(promisedDate)) throw httpError(400, 'Enter a valid supplier promise date.');
  if (nextActionDate && !isValidDate(nextActionDate)) throw httpError(400, 'Enter a valid next-action date.');
  if (Boolean(nextAction) !== Boolean(nextActionDate)) throw httpError(400, 'A next action and its due date must be provided together.');
  if (completeTask && (nextAction || nextActionDate)) throw httpError(400, 'A completed task cannot also schedule a new action.');

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const request = await findRequest(connection, req.params.id, true, req.auth.organization_id);
    if (request.version !== version) throw httpError(409, 'This request changed elsewhere. Refresh and retry.');
    const status = promisedDate && isOutstanding(request.status) ? 'PROMISED' : request.status;
    await connection.execute(
      `UPDATE quote_requests
       SET status = ?, supplier_promised_date = COALESCE(?, supplier_promised_date),
           next_action = IF(?, NULL, IF(?, ?, next_action)),
           next_action_date = IF(?, NULL, IF(?, ?, next_action_date)), version = version + 1
       WHERE id = ? AND version = ?`,
      [status, promisedDate || null, completeTask, Boolean(nextAction), nextAction?.trim() || null,
        completeTask, Boolean(nextActionDate), nextActionDate || null, req.params.id, version]
    );
    await addActivity(connection, req.params.id, type, notes?.trim() || 'Follow-up task completed.', {
      outcome,
      actor_name: req.auth.display_name,
      promised_date: promisedDate,
      next_action: nextAction,
      next_action_date: nextActionDate,
      manager_review_flagged: type === 'ESCALATION'
    });
    await connection.commit();
    res.status(201).json({
      request: await findRequest(pool, req.params.id, false, req.auth.organization_id),
      manager_review_flagged: type === 'ESCALATION'
    });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.post('/api/requests/:id/quotes', requireRoles(...quoteEditors), asyncRoute(async (req, res) => {
  const version = requireVersion(req.body.version);
  const quote = parseQuoteFields(req.body);
  const source = req.body.source?.trim() || 'Email / phone';
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const request = await findRequest(connection, req.params.id, true, req.auth.organization_id);
    if (request.version !== version) throw httpError(409, 'This request changed elsewhere. Refresh and retry.');
    await connection.execute(
      `UPDATE quotes SET approval_status = 'SUPERSEDED', version = version + 1
       WHERE quote_request_id = ? AND approval_status IN ('PENDING', 'APPROVED', 'REJECTED')`,
      [req.params.id]
    );
    const [result] = await connection.execute(
      `INSERT INTO quotes
        (quote_request_id, amount, currency, taxes, freight, installation, exclusions, delivery_terms, source, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.params.id, quote.amount, quote.currency, quote.taxes, quote.freight, quote.installation,
        quote.exclusions, quote.deliveryTerms, source, quote.receivedDate]
    );
    await connection.execute(
      'UPDATE quote_requests SET status = ?, next_action = NULL, next_action_date = NULL, version = version + 1 WHERE id = ? AND version = ?',
      ['RECEIVED', req.params.id, version]
    );
    await connection.execute(
      `UPDATE plug_estimates SET status = 'REPLACED', replacement_quote_id = ?,
        variance = ? - amount, replaced_at = CURRENT_TIMESTAMP
       WHERE quote_request_id = ? AND status = 'ACTIVE'`,
      [result.insertId, quote.amount + quote.taxes + quote.freight + quote.installation, req.params.id]
    );
    await addActivity(connection, req.params.id, 'QUOTE', 'Quotation recorded; response status set to RECEIVED.', { actor_name: req.auth.display_name });
    await connection.commit();
    const [quoteRows] = await pool.execute('SELECT * FROM quotes WHERE id = ?', [result.insertId]);
    res.status(201).json({
      quote: { ...quoteRows[0], is_late: quoteIsLate(quoteRows[0].received_at, request.requested_due_date) },
      request: await findRequest(pool, req.params.id, false, req.auth.organization_id)
    });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.post('/api/quotes/:id/approval', requireRoles('OWNER_MANAGER', 'LEAD_ESTIMATOR', 'ESTIMATOR'), asyncRoute(async (req, res) => {
  const version = requireVersion(req.body.version);
  const status = req.body.status;
  const note = typeof req.body.note === 'string' ? req.body.note.trim() : '';
  if (!['APPROVED', 'REJECTED'].includes(status)) throw httpError(400, 'Choose approve or reject for this quotation.');
  if (note.length > 2000) throw httpError(400, 'Approval note must be under 2,000 characters.');
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [quotes] = await connection.execute(
      `SELECT q.id, q.quote_request_id, q.approval_status, q.version, qr.package_name, s.company_name
       FROM quotes q
       JOIN quote_requests qr ON qr.id = q.quote_request_id
       JOIN bids b ON b.id = qr.bid_id
       JOIN suppliers s ON s.id = qr.supplier_id
       WHERE q.id = ? AND b.organization_id = ? FOR UPDATE`,
      [req.params.id, req.auth.organization_id]
    );
    const quote = quotes[0];
    if (!quote) throw httpError(404, 'Quotation not found.');
    if (Number(quote.version) !== version) throw httpError(409, 'This quotation changed elsewhere. Refresh and retry.');
    if (quote.approval_status !== 'PENDING') throw httpError(409, 'Only pending quotations can be approved or rejected.');
    await connection.execute(
      `UPDATE quotes
       SET approval_status = ?, approval_note = ?, reviewed_by_user_id = ?, reviewed_at = CURRENT_TIMESTAMP,
           version = version + 1
       WHERE id = ? AND version = ?`,
      [status, note || null, req.auth.user_id, req.params.id, version]
    );
    await addActivity(connection, quote.quote_request_id, 'QUOTE',
      `Quotation ${status.toLowerCase()} by ${req.auth.display_name}.${note ? ` ${note}` : ''}`,
      { actor_name: req.auth.display_name });
    await connection.commit();
    res.json({ quote_id: Number(req.params.id), approval_status: status });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.post('/api/requests/:id/plugs', requireRoles('OWNER_MANAGER', 'LEAD_ESTIMATOR', 'ESTIMATOR'), asyncRoute(async (req, res) => {
  const version = requireVersion(req.body.version);
  const errors = validatePlug(req.body);
  if (errors.length) throw httpError(400, errors.join(' '));
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const request = await findRequest(connection, req.params.id, true, req.auth.organization_id);
    if (request.version !== version) throw httpError(409, 'This request changed elsewhere. Refresh and retry.');
    const [result] = await connection.execute(
      `INSERT INTO plug_estimates
        (quote_request_id, amount, estimate_line, assumption, source, risk_level)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [req.params.id, Number(req.body.amount), req.body.estimate_line.trim(), req.body.assumption.trim(),
        req.body.source.trim(), req.body.risk_level || 'MEDIUM']
    );
    await connection.execute('UPDATE quote_requests SET version = version + 1 WHERE id = ? AND version = ?', [req.params.id, version]);
    await addActivity(connection, req.params.id, 'PLUG', `Plug created for "${req.body.estimate_line.trim()}".`, { actor_name: req.auth.display_name });
    await connection.commit();
    const [plugs] = await pool.execute('SELECT * FROM plug_estimates WHERE id = ?', [result.insertId]);
    res.status(201).json({ plug: plugs[0], request: await findRequest(pool, req.params.id, false, req.auth.organization_id) });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.get('/api/tasks', requireRoles(...followUpEditors), asyncRoute(async (req, res) => {
  const today = isValidDate(req.query.date) ? req.query.date : new Date().toISOString().slice(0, 10);
  const params = [today];
  let ownerFilter = '';
  if (req.query.owner) {
    ownerFilter = 'AND qr.owner_name = ?';
    params.push(req.query.owner);
  }
  const [tasks] = await pool.execute(
    `SELECT qr.id AS request_id, qr.bid_id, qr.version, qr.owner_name, qr.package_name, qr.next_action, qr.next_action_date,
       qr.status, qr.critical, s.company_name, b.project_name, b.bid_number,
       (qr.next_action_date < ?) AS overdue
     FROM quote_requests qr JOIN suppliers s ON s.id = qr.supplier_id JOIN bids b ON b.id = qr.bid_id
     WHERE qr.next_action IS NOT NULL AND qr.status IN ('NOT_SENT','SENT','ACKNOWLEDGED','PROMISED','PARTIAL')
       AND qr.next_action_date <= ? AND b.organization_id = ? ${ownerFilter}
     ORDER BY qr.next_action_date, qr.critical DESC`,
    [today, today, req.auth.organization_id, ...params.slice(1)]
  );
  res.json({ tasks });
}));

function validateImportRows(rows, bidDeadline) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 500) {
    throw httpError(400, 'Choose between 1 and 500 supplier rows.');
  }
  return rows.map((row) => {
    const input = row && typeof row === 'object' && !Array.isArray(row) ? row : {};
    const errors = [];
    if (input !== row) errors.push('Row must be an object.');
    if (!input.package_name?.trim()) errors.push('Package is required.');
    if (!input.supplier_name?.trim()) errors.push('Supplier is required.');
    if (!input.owner_name?.trim()) errors.push('Owner is required.');
    if (!isValidDate(input.requested_due_date)) errors.push('Requested date must use YYYY-MM-DD.');
    else if (bidDeadline && input.requested_due_date >= bidDeadline) errors.push('Supplier deadline must be before the bid deadline.');
    return { input, errors };
  });
}

app.post('/api/import/preview', requireRoles('OWNER_MANAGER', 'LEAD_ESTIMATOR', 'PROCUREMENT_COORDINATOR'), asyncRoute(async (req, res) => {
  const bidId = Number(req.body.bid_id);
  if (!Number.isInteger(bidId) || bidId < 1) throw httpError(400, 'Select an active bid before importing.');
  const [bids] = await pool.execute(
    'SELECT id, bid_deadline FROM bids WHERE id = ? AND status = ? AND organization_id = ?',
    [bidId, 'ACTIVE', req.auth.organization_id]
  );
  if (!bids[0]) throw httpError(404, 'Active bid not found.');
  const rows = validateImportRows(req.body.rows, bids[0].bid_deadline);
  const [existing] = await pool.execute(
    `SELECT qr.package_name, s.company_name FROM quote_requests qr
    JOIN suppliers s ON s.id = qr.supplier_id WHERE qr.bid_id = ? AND s.organization_id = ?`,
    [bidId, req.auth.organization_id]
  );
  const keys = new Set(existing.map((row) => `${row.package_name.trim().toLowerCase()}|${row.company_name.trim().toLowerCase()}`));
  for (const row of rows) {
    const key = `${row.input.package_name?.trim().toLowerCase()}|${row.input.supplier_name?.trim().toLowerCase()}`;
    if (!row.errors.length && keys.has(key)) row.errors.push('Duplicate supplier/package row.');
    keys.add(key);
  }
  const validCount = rows.filter((row) => !row.errors.length).length;
  const duplicateCount = rows.filter((row) => row.errors.some((error) => error.startsWith('Duplicate'))).length;
  res.json({
    rows,
    valid_count: validCount,
    duplicate_count: duplicateCount,
    invalid_count: rows.length - validCount - duplicateCount
  });
}));

app.post('/api/import/bulk', requireRoles('OWNER_MANAGER', 'LEAD_ESTIMATOR', 'PROCUREMENT_COORDINATOR'), asyncRoute(async (req, res) => {
  const bidId = Number(req.body.bid_id);
  if (!Number.isInteger(bidId) || bidId < 1) throw httpError(400, 'Select an active bid before importing.');
  const rows = validateImportRows(req.body.rows);
  if (rows.some((row) => row.errors.length)) throw httpError(400, 'Fix invalid rows and review duplicates before importing.');
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [bids] = await connection.execute(
      'SELECT * FROM bids WHERE id = ? AND status = ? AND organization_id = ? FOR UPDATE',
      [bidId, 'ACTIVE', req.auth.organization_id]
    );
    if (!bids[0]) throw httpError(404, 'Active bid not found.');
    const checkedRows = validateImportRows(req.body.rows, bids[0].bid_deadline);
    if (checkedRows.some((row) => row.errors.length)) throw httpError(400, 'Fix invalid rows and review duplicates before importing.');
    const imported = [];
    for (const { input } of checkedRows) {
      const packageName = input.package_name.trim();
      const supplierName = input.supplier_name.trim();
      const [existingSupplier] = await connection.execute(
        'SELECT id FROM suppliers WHERE company_name = ? AND organization_id = ?',
        [supplierName, req.auth.organization_id]
      );
      let supplierId = existingSupplier[0]?.id;
      if (!supplierId) {
        const [createdSupplier] = await connection.execute(
          'INSERT INTO suppliers (organization_id, company_name, contact_name, email, phone) VALUES (?, ?, ?, ?, ?)',
          [req.auth.organization_id, supplierName, input.contact_name?.trim() || null, input.email?.trim() || null, input.phone?.trim() || null]
        );
        supplierId = createdSupplier.insertId;
      }
      const [duplicate] = await connection.execute(
        'SELECT id FROM quote_requests WHERE bid_id = ? AND supplier_id = ? AND package_name = ?',
        [bidId, supplierId, packageName]
      );
      if (duplicate[0]) throw httpError(409, `A ${supplierName} / ${packageName} response already exists.`);
      const [created] = await connection.execute(
        `INSERT INTO quote_requests
          (bid_id, supplier_id, package_name, owner_name, requested_due_date, status, critical)
         VALUES (?, ?, ?, ?, ?, 'NOT_SENT', ?)`,
        [bidId, supplierId, packageName, input.owner_name.trim(), input.requested_due_date, /^(true|1|yes)$/i.test(String(input.critical || ''))]
      );
      imported.push(created.insertId);
    }
    await connection.commit();
    res.status(201).json({ imported_count: imported.length, request_ids: imported });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

const upload = multer({
  storage: multer.diskStorage({
    destination: async (_req, _file, callback) => {
      try {
        const directory = getStorageDirectory();
        await mkdir(directory, { recursive: true });
        callback(null, directory);
      } catch (error) {
        callback(error);
      }
    },
    filename: (_req, file, callback) => callback(null, `${randomUUID()}${allowedTypes.get(file.mimetype)}`)
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!allowedTypes.has(file.mimetype)) return callback(httpError(400, 'Use PDF, Excel, CSV, PNG or JPEG files.'));
    callback(null, true);
  }
});

const catalogImageTypes = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png']
]);
const catalogImageUpload = multer({
  storage: multer.diskStorage({
    destination: async (_req, _file, callback) => {
      try {
        const directory = getStorageDirectory();
        await mkdir(directory, { recursive: true });
        callback(null, directory);
      } catch (error) {
        callback(error);
      }
    },
    filename: (_req, file, callback) => callback(null, `${randomUUID()}${catalogImageTypes.get(file.mimetype)}`)
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!catalogImageTypes.has(file.mimetype)) return callback(httpError(400, 'Use a PNG or JPEG product image.'));
    callback(null, true);
  }
});

app.get('/api/bids/:id/documents', requireInternal, asyncRoute(async (req, res) => {
  const [bids] = await pool.execute(
    'SELECT id FROM bids WHERE id = ? AND organization_id = ?',
    [req.params.id, req.auth.organization_id]
  );
  if (!bids[0]) throw httpError(404, 'Project not found.');
  const [documents] = await pool.execute(
    `SELECT d.*, u.display_name AS uploaded_by_name,
       (SELECT COUNT(*) FROM bid_document_events e WHERE e.document_id = d.id AND e.event_type = 'VIEWED') AS view_count,
       (SELECT COUNT(*) FROM bid_document_events e WHERE e.document_id = d.id AND e.event_type = 'DOWNLOADED') AS download_count
     FROM bid_documents d
     JOIN users u ON u.id = d.uploaded_by
     WHERE d.bid_id = ?
     ORDER BY d.created_at DESC, d.id DESC`,
    [req.params.id]
  );
  const ids = documents.map((document) => document.id);
  let events = [];
  if (ids.length) {
    const placeholders = ids.map(() => '?').join(',');
    [events] = await pool.query(
      `SELECT e.document_id, e.event_type, e.created_at, u.display_name, u.email
       FROM bid_document_events e JOIN users u ON u.id = e.user_id
       WHERE e.document_id IN (${placeholders})
       ORDER BY e.created_at DESC, e.id DESC LIMIT 50`,
      ids
    );
  }
  res.json({ documents, events });
}));

app.post('/api/bids/:id/documents', requireRoles(...bidEditors), upload.single('file'), asyncRoute(async (req, res) => {
  if (!req.file) throw httpError(400, 'Choose a project document to upload.');
  const category = typeof req.body.category === 'string' ? req.body.category.trim() : 'Plans';
  const revision = typeof req.body.revision === 'string' ? req.body.revision.trim() : '';
  if (!category || category.length > 80 || revision.length > 80
    || !['true', 'false'].includes(req.body.supplier_access)) {
    await unlink(req.file.path);
    throw httpError(400, 'Check the document category, revision and supplier access setting.');
  }
  const [bids] = await pool.execute(
    'SELECT id FROM bids WHERE id = ? AND organization_id = ?',
    [req.params.id, req.auth.organization_id]
  );
  if (!bids[0]) {
    await unlink(req.file.path);
    throw httpError(404, 'Project not found.');
  }
  try {
    const [result] = await pool.execute(
      `INSERT INTO bid_documents
        (bid_id, uploaded_by, original_name, storage_name, mime_type, size_bytes, category, revision, supplier_access)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.params.id, req.auth.user_id, path.basename(req.file.originalname).slice(0, 255),
        req.file.filename, req.file.mimetype, req.file.size, category, revision || null,
        req.body.supplier_access === 'true']
    );
    res.status(201).json({ document_id: result.insertId });
  } catch (error) {
    await unlink(req.file.path);
    throw error;
  }
}));

app.get('/api/bids/:id/documents/:documentId/download', requireInternal, asyncRoute(async (req, res) => {
  const [documents] = await pool.execute(
    `SELECT d.* FROM bid_documents d
     JOIN bids b ON b.id = d.bid_id
     WHERE d.id = ? AND d.bid_id = ? AND b.organization_id = ?`,
    [req.params.documentId, req.params.id, req.auth.organization_id]
  );
  if (!documents[0]) throw httpError(404, 'Project document not found.');
  await pool.execute(
    "INSERT INTO bid_document_events (document_id, user_id, event_type) VALUES (?, ?, 'DOWNLOADED')",
    [documents[0].id, req.auth.user_id]
  );
  const filePath = path.join(getStorageDirectory(), path.basename(documents[0].storage_name));
  res.setHeader('Cache-Control', 'private, no-store');
  res.download(filePath, documents[0].original_name, (error) => {
    if (error && !res.headersSent) res.status(error.statusCode === 404 ? 404 : 500).json({ error: 'Unable to retrieve project document.' });
  });
}));

app.get('/api/bids/:id/documents/:documentId/view', requireInternal, asyncRoute(async (req, res) => {
  const [documents] = await pool.execute(
    `SELECT d.* FROM bid_documents d
     JOIN bids b ON b.id = d.bid_id
     WHERE d.id = ? AND d.bid_id = ? AND b.organization_id = ?`,
    [req.params.documentId, req.params.id, req.auth.organization_id]
  );
  if (!documents[0]) throw httpError(404, 'Project document not found.');
  await pool.execute(
    "INSERT INTO bid_document_events (document_id, user_id, event_type) VALUES (?, ?, 'VIEWED')",
    [documents[0].id, req.auth.user_id]
  );
  const filePath = path.join(getStorageDirectory(), path.basename(documents[0].storage_name));
  res.setHeader('Cache-Control', 'private, no-store');
  res.type(documents[0].mime_type).sendFile(filePath, (error) => {
    if (error && !res.headersSent) res.status(error.statusCode === 404 ? 404 : 500).json({ error: 'Unable to retrieve project document.' });
  });
}));

app.delete('/api/bids/:id/documents/:documentId', requireRoles(...bidEditors), asyncRoute(async (req, res) => {
  const [documents] = await pool.execute(
    `SELECT d.* FROM bid_documents d
     JOIN bids b ON b.id = d.bid_id
     WHERE d.id = ? AND d.bid_id = ? AND b.organization_id = ?`,
    [req.params.documentId, req.params.id, req.auth.organization_id]
  );
  if (!documents[0]) throw httpError(404, 'Project document not found.');
  await pool.execute('DELETE FROM bid_documents WHERE id = ?', [documents[0].id]);
  try {
    await unlink(path.join(getStorageDirectory(), path.basename(documents[0].storage_name)));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  res.json({ deleted: true });
}));

app.get('/api/supplier/documents', requireRoles('SUPPLIER'), asyncRoute(async (req, res) => {
  const isProfileAccount = Number(req.auth.supplier_profile_id) > 0;
  const supplierClause = isProfileAccount
    ? 's.supplier_profile_id = ?'
    : 'qr.supplier_id = ? AND b.organization_id = ?';
  const params = isProfileAccount
    ? [req.auth.supplier_profile_id]
    : [req.auth.supplier_id, req.auth.organization_id];
  const [documents] = await pool.query(
    `SELECT DISTINCT d.id, d.bid_id, d.original_name, d.mime_type, d.size_bytes, d.category,
       d.revision, d.created_at, b.project_name, b.bid_number
     FROM bid_documents d
     JOIN bids b ON b.id = d.bid_id
     JOIN quote_requests qr ON qr.bid_id = b.id AND qr.sent_at IS NOT NULL
     JOIN suppliers s ON s.id = qr.supplier_id
     WHERE d.supplier_access = TRUE AND ${supplierClause}
     ORDER BY b.project_name, d.created_at DESC`,
    params
  );
  res.json({ documents });
}));

app.get('/api/supplier/documents/:id/view', requireRoles('SUPPLIER'), asyncRoute(async (req, res) => {
  const isProfileAccount = Number(req.auth.supplier_profile_id) > 0;
  const supplierClause = isProfileAccount
    ? 's.supplier_profile_id = ?'
    : 'qr.supplier_id = ? AND b.organization_id = ?';
  const params = isProfileAccount
    ? [req.params.id, req.auth.supplier_profile_id]
    : [req.params.id, req.auth.supplier_id, req.auth.organization_id];
  const [documents] = await pool.query(
    `SELECT d.* FROM bid_documents d
     JOIN bids b ON b.id = d.bid_id
     JOIN quote_requests qr ON qr.bid_id = b.id AND qr.sent_at IS NOT NULL
     JOIN suppliers s ON s.id = qr.supplier_id
     WHERE d.id = ? AND d.supplier_access = TRUE AND ${supplierClause}
     LIMIT 1`,
    params
  );
  if (!documents[0]) throw httpError(404, 'Project document not found.');
  await pool.execute(
    "INSERT INTO bid_document_events (document_id, user_id, event_type) VALUES (?, ?, 'VIEWED')",
    [documents[0].id, req.auth.user_id]
  );
  const filePath = path.join(getStorageDirectory(), path.basename(documents[0].storage_name));
  res.setHeader('Cache-Control', 'private, no-store');
  res.type(documents[0].mime_type).sendFile(filePath, (error) => {
    if (error && !res.headersSent) res.status(error.statusCode === 404 ? 404 : 500).json({ error: 'Unable to retrieve project document.' });
  });
}));

app.get('/api/supplier/documents/:id/download', requireRoles('SUPPLIER'), asyncRoute(async (req, res) => {
  const isProfileAccount = Number(req.auth.supplier_profile_id) > 0;
  const supplierClause = isProfileAccount
    ? 's.supplier_profile_id = ?'
    : 'qr.supplier_id = ? AND b.organization_id = ?';
  const params = isProfileAccount
    ? [req.params.id, req.auth.supplier_profile_id]
    : [req.params.id, req.auth.supplier_id, req.auth.organization_id];
  const [documents] = await pool.query(
    `SELECT d.* FROM bid_documents d
     JOIN bids b ON b.id = d.bid_id
     JOIN quote_requests qr ON qr.bid_id = b.id AND qr.sent_at IS NOT NULL
     JOIN suppliers s ON s.id = qr.supplier_id
     WHERE d.id = ? AND d.supplier_access = TRUE AND ${supplierClause}
     LIMIT 1`,
    params
  );
  if (!documents[0]) throw httpError(404, 'Project document not found.');
  await pool.execute(
    "INSERT INTO bid_document_events (document_id, user_id, event_type) VALUES (?, ?, 'DOWNLOADED')",
    [documents[0].id, req.auth.user_id]
  );
  const filePath = path.join(getStorageDirectory(), path.basename(documents[0].storage_name));
  res.setHeader('Cache-Control', 'private, no-store');
  res.download(filePath, documents[0].original_name, (error) => {
    if (error && !res.headersSent) res.status(error.statusCode === 404 ? 404 : 500).json({ error: 'Unable to retrieve project document.' });
  });
}));

app.post('/api/requests/:id/attachments', requireRoles(...quoteEditors, 'SUPPLIER'), upload.single('file'), asyncRoute(async (req, res) => {
  if (!req.file) throw httpError(400, 'Choose an attachment to upload.');
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const request = req.auth.role === 'SUPPLIER'
      ? await findSupplierRequest(connection, req.params.id, true, req.auth)
      : await findRequest(connection, req.params.id, true, req.auth.organization_id);
    const [result] = await connection.execute(
      `INSERT INTO attachments (quote_request_id, original_name, storage_name, mime_type, size_bytes)
       VALUES (?, ?, ?, ?, ?)`,
      [req.params.id, path.basename(req.file.originalname).slice(0, 255), req.file.filename, req.file.mimetype, req.file.size]
    );
    await connection.execute('UPDATE quote_requests SET version = version + 1 WHERE id = ?', [req.params.id]);
    await addActivity(connection, req.params.id, 'ATTACHMENT', `Attached ${path.basename(req.file.originalname)}.`, { actor_name: req.auth.display_name });
    await connection.commit();
    res.status(201).json({
      attachment: {
        id: result.insertId,
        quote_request_id: request.id,
        original_name: path.basename(req.file.originalname),
        mime_type: req.file.mimetype,
        size_bytes: req.file.size
      }
    });
  } catch (error) {
    await connection.rollback();
    await unlink(req.file.path).catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}));

app.get('/api/attachments/:id/download', asyncRoute(async (req, res) => {
  const isSupplierProfile = req.auth.role === 'SUPPLIER' && Number(req.auth.supplier_profile_id) > 0;
  const supplierClause = req.auth.role === 'SUPPLIER'
    ? isSupplierProfile ? 'AND s.supplier_profile_id = ?' : 'AND qr.supplier_id = ? AND b.organization_id = ?'
    : 'AND b.organization_id = ?';
  const params = req.auth.role !== 'SUPPLIER'
    ? [req.params.id, req.auth.organization_id]
    : isSupplierProfile
      ? [req.params.id, req.auth.supplier_profile_id]
      : [req.params.id, req.auth.supplier_id, req.auth.organization_id];
  const [rows] = await pool.execute(
    `SELECT at.* FROM attachments at
     JOIN quote_requests qr ON qr.id = at.quote_request_id
     JOIN bids b ON b.id = qr.bid_id
     JOIN suppliers s ON s.id = qr.supplier_id
     WHERE at.id = ? ${supplierClause}`,
    params
  );
  if (!rows[0]) throw httpError(404, 'Attachment not found.');
  const filePath = path.join(getStorageDirectory(), path.basename(rows[0].storage_name));
  res.download(filePath, rows[0].original_name, (error) => {
    if (error && !res.headersSent) res.status(error.statusCode === 404 ? 404 : 500).json({ error: 'Unable to retrieve attachment.' });
  });
}));

app.get('/api/suppliers', requireInternal, asyncRoute(async (req, res) => {
  const [suppliers] = await pool.execute(
    'SELECT * FROM suppliers WHERE organization_id = ? ORDER BY company_name',
    [req.auth.organization_id]
  );
  const [profiles] = await pool.execute(
    `SELECT sp.id, sp.organization_id, sp.contact_name, sp.email, sp.phone, sp.location_city,
       sp.location_region, sp.postal_code, sp.country_code, sp.applicable_tax_rate,
       o.name AS company_name
     FROM supplier_profiles sp
     JOIN organizations o ON o.id = sp.organization_id
     WHERE sp.is_discoverable = TRUE AND o.account_type = 'SUPPLIER'
     ORDER BY o.name`
  );
  res.json({ suppliers, profiles });
}));

app.get('/api/supplier/profile', requireRoles('SUPPLIER'), asyncRoute(async (req, res) => {
  const profileId = Number(req.auth.supplier_profile_id);
  if (!Number.isInteger(profileId) || profileId < 1) throw httpError(404, 'Supplier profile not found.');
  const [profiles] = await pool.execute(
    `SELECT sp.*, o.name AS company_name
     FROM supplier_profiles sp JOIN organizations o ON o.id = sp.organization_id
     WHERE sp.id = ? AND sp.organization_id = ? AND o.account_type = 'SUPPLIER'`,
    [profileId, req.auth.organization_id]
  );
  if (!profiles[0]) throw httpError(404, 'Supplier profile not found.');
  const [areas] = await pool.execute(
    'SELECT region_name FROM supplier_service_areas WHERE supplier_profile_id = ? ORDER BY region_name',
    [profileId]
  );
  const [catalog] = await pool.execute(
    `SELECT id, item_name, description, unit_of_measure, price, currency, tax_rate,
       image_original_name, image_mime_type, created_at, updated_at
     FROM supplier_catalog_items WHERE supplier_profile_id = ? ORDER BY item_name`,
    [profileId]
  );
  res.json({
    profile: { ...profiles[0], service_areas: areas.map((area) => area.region_name) },
    catalog: catalog.map((item) => ({
      ...item,
      image_url: item.image_mime_type ? `/supplier/catalog/${item.id}/image` : null
    }))
  });
}));

app.put('/api/supplier/profile', requireRoles('SUPPLIER'), asyncRoute(async (req, res) => {
  const profileId = Number(req.auth.supplier_profile_id);
  const companyName = typeof req.body.company_name === 'string' ? req.body.company_name.trim() : '';
  const contactName = typeof req.body.contact_name === 'string' ? req.body.contact_name.trim() : '';
  const phone = typeof req.body.phone === 'string' ? req.body.phone.trim() : '';
  const locationCity = typeof req.body.location_city === 'string' ? req.body.location_city.trim() : '';
  const locationRegion = typeof req.body.location_region === 'string' ? req.body.location_region.trim() : '';
  const postalCode = typeof req.body.postal_code === 'string' ? req.body.postal_code.trim() : '';
  const countryCode = typeof req.body.country_code === 'string' ? req.body.country_code.trim().toUpperCase() : '';
  const rawTaxRate = req.body.applicable_tax_rate;
  const taxRate = rawTaxRate === '' || rawTaxRate === null || rawTaxRate === undefined ? null : Number(rawTaxRate);
  const rawAreas = req.body.service_areas;
  if (!Number.isInteger(profileId) || profileId < 1) throw httpError(404, 'Supplier profile not found.');
  if (!companyName || companyName.length > 180 || !contactName || contactName.length > 120
    || phone.length > 50 || locationCity.length > 120 || locationRegion.length > 120 || postalCode.length > 24
    || (countryCode && !/^[A-Z]{2}$/.test(countryCode))) {
    throw httpError(400, 'Check your supplier contact and location details.');
  }
  if (taxRate !== null && (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 999.9999)) {
    throw httpError(400, 'Tax rate must be between 0 and 999.9999 percent.');
  }
  if (!Array.isArray(rawAreas) || rawAreas.length > 50
    || rawAreas.some((area) => typeof area !== 'string' || !area.trim() || area.trim().length > 180)) {
    throw httpError(400, 'Add up to 50 valid service areas.');
  }
  const areas = [...new Set(rawAreas.map((area) => area.trim()))];
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [profiles] = await connection.execute(
      'SELECT id FROM supplier_profiles WHERE id = ? AND organization_id = ? FOR UPDATE',
      [profileId, req.auth.organization_id]
    );
    if (!profiles[0]) throw httpError(404, 'Supplier profile not found.');
    await connection.execute(
      `UPDATE supplier_profiles
       SET contact_name = ?, phone = ?, location_city = ?, location_region = ?, postal_code = ?,
           country_code = ?, applicable_tax_rate = ?
       WHERE id = ?`,
      [contactName, phone || null, locationCity || null, locationRegion || null, postalCode || null,
        countryCode || null, taxRate, profileId]
    );
    await connection.execute('UPDATE organizations SET name = ? WHERE id = ?', [companyName, req.auth.organization_id]);
    await connection.execute('UPDATE users SET display_name = ? WHERE id = ?', [contactName, req.auth.user_id]);
    await connection.execute(
      'UPDATE suppliers SET company_name = ?, contact_name = ?, phone = ? WHERE supplier_profile_id = ?',
      [companyName, contactName, phone || null, profileId]
    );
    await connection.execute('DELETE FROM supplier_service_areas WHERE supplier_profile_id = ?', [profileId]);
    for (const area of areas) {
      await connection.execute(
        'INSERT INTO supplier_service_areas (supplier_profile_id, region_name) VALUES (?, ?)',
        [profileId, area]
      );
    }
    await connection.commit();
    res.json({ saved: true });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.post('/api/supplier/catalog', requireRoles('SUPPLIER'), asyncRoute(async (req, res) => {
  const profileId = Number(req.auth.supplier_profile_id);
  const itemName = typeof req.body.item_name === 'string' ? req.body.item_name.trim() : '';
  const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
  const unitOfMeasure = typeof req.body.unit_of_measure === 'string' ? req.body.unit_of_measure.trim() : '';
  const currency = typeof req.body.currency === 'string' ? req.body.currency.trim().toUpperCase() : 'USD';
  const price = req.body.price === '' || req.body.price === null || req.body.price === undefined ? null : Number(req.body.price);
  const taxRate = req.body.tax_rate === '' || req.body.tax_rate === null || req.body.tax_rate === undefined ? null : Number(req.body.tax_rate);
  if (!Number.isInteger(profileId) || profileId < 1) throw httpError(404, 'Supplier profile not found.');
  if (!itemName || itemName.length > 180 || !description || description.length > 20000
    || unitOfMeasure.length > 50 || !/^[A-Z]{3}$/.test(currency)) {
    throw httpError(400, 'Check the catalog item name, description, unit and currency.');
  }
  if (price !== null && (!Number.isFinite(price) || price < 0 || price > 999999999999.99)) {
    throw httpError(400, 'Catalog price must be a non-negative amount.');
  }
  if (taxRate !== null && (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 999.9999)) {
    throw httpError(400, 'Tax rate must be between 0 and 999.9999 percent.');
  }
  const [result] = await pool.execute(
    `INSERT INTO supplier_catalog_items
      (supplier_profile_id, item_name, description, unit_of_measure, price, currency, tax_rate)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [profileId, itemName, description, unitOfMeasure || null, price, currency, taxRate]
  );
  res.status(201).json({ item_id: result.insertId });
}));

app.put('/api/supplier/catalog/:id', requireRoles('SUPPLIER'), asyncRoute(async (req, res) => {
  const profileId = Number(req.auth.supplier_profile_id);
  const itemId = Number(req.params.id);
  const itemName = typeof req.body.item_name === 'string' ? req.body.item_name.trim() : '';
  const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
  const unitOfMeasure = typeof req.body.unit_of_measure === 'string' ? req.body.unit_of_measure.trim() : '';
  const currency = typeof req.body.currency === 'string' ? req.body.currency.trim().toUpperCase() : '';
  const price = req.body.price === '' || req.body.price === null || req.body.price === undefined ? null : Number(req.body.price);
  const taxRate = req.body.tax_rate === '' || req.body.tax_rate === null || req.body.tax_rate === undefined ? null : Number(req.body.tax_rate);
  if (!Number.isInteger(profileId) || profileId < 1 || !Number.isInteger(itemId) || itemId < 1) throw httpError(404, 'Catalog item not found.');
  if (!itemName || itemName.length > 180 || !description || description.length > 20000
    || unitOfMeasure.length > 50 || !/^[A-Z]{3}$/.test(currency)) {
    throw httpError(400, 'Check the catalog item name, description, unit and currency.');
  }
  if (price !== null && (!Number.isFinite(price) || price < 0 || price > 999999999999.99)) {
    throw httpError(400, 'Catalog price must be a non-negative amount.');
  }
  if (taxRate !== null && (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 999.9999)) {
    throw httpError(400, 'Tax rate must be between 0 and 999.9999 percent.');
  }
  const [result] = await pool.execute(
    `UPDATE supplier_catalog_items
     SET item_name = ?, description = ?, unit_of_measure = ?, price = ?, currency = ?, tax_rate = ?
     WHERE id = ? AND supplier_profile_id = ?`,
    [itemName, description, unitOfMeasure || null, price, currency, taxRate, itemId, profileId]
  );
  if (!result.affectedRows) throw httpError(404, 'Catalog item not found.');
  res.json({ saved: true });
}));

app.delete('/api/supplier/catalog/:id', requireRoles('SUPPLIER'), asyncRoute(async (req, res) => {
  const profileId = Number(req.auth.supplier_profile_id);
  const itemId = Number(req.params.id);
  const [items] = await pool.execute(
    'SELECT image_storage_name FROM supplier_catalog_items WHERE id = ? AND supplier_profile_id = ?',
    [itemId, profileId]
  );
  if (!items[0]) throw httpError(404, 'Catalog item not found.');
  await pool.execute('DELETE FROM supplier_catalog_items WHERE id = ? AND supplier_profile_id = ?', [itemId, profileId]);
  if (items[0].image_storage_name) {
    try {
      await unlink(path.join(getStorageDirectory(), path.basename(items[0].image_storage_name)));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  res.json({ deleted: true });
}));

app.post('/api/supplier/catalog/:id/image', requireRoles('SUPPLIER'), catalogImageUpload.single('file'), asyncRoute(async (req, res) => {
  if (!req.file) throw httpError(400, 'Choose a PNG or JPEG product image.');
  const profileId = Number(req.auth.supplier_profile_id);
  const itemId = Number(req.params.id);
  let previousImage;
  try {
    const [items] = await pool.execute(
      'SELECT image_storage_name FROM supplier_catalog_items WHERE id = ? AND supplier_profile_id = ?',
      [itemId, profileId]
    );
    if (!items[0]) throw httpError(404, 'Catalog item not found.');
    previousImage = items[0].image_storage_name;
    await pool.execute(
      `UPDATE supplier_catalog_items
       SET image_storage_name = ?, image_original_name = ?, image_mime_type = ?
       WHERE id = ? AND supplier_profile_id = ?`,
      [req.file.filename, path.basename(req.file.originalname).slice(0, 255), req.file.mimetype, itemId, profileId]
    );
  } catch (error) {
    try {
      await unlink(req.file.path);
    } catch (cleanupError) {
      if (cleanupError.code !== 'ENOENT') throw cleanupError;
    }
    throw error;
  }
  if (previousImage) {
    try {
      await unlink(path.join(getStorageDirectory(), path.basename(previousImage)));
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('Unable to remove the replaced supplier catalog image.', error);
    }
  }
  res.status(201).json({ image_url: `/supplier/catalog/${itemId}/image` });
}));

app.get('/api/supplier/catalog/:id/image', requireRoles(...internalRoles, 'SUPPLIER'), asyncRoute(async (req, res) => {
  const itemId = Number(req.params.id);
  const params = req.auth.role === 'SUPPLIER'
    ? [itemId, req.auth.supplier_profile_id]
    : [itemId];
  const ownerClause = req.auth.role === 'SUPPLIER' ? 'AND ci.supplier_profile_id = ?' : 'AND sp.is_discoverable = TRUE';
  const [items] = await pool.query(
    `SELECT ci.image_storage_name, ci.image_original_name, ci.image_mime_type
     FROM supplier_catalog_items ci
     JOIN supplier_profiles sp ON sp.id = ci.supplier_profile_id
     JOIN organizations o ON o.id = sp.organization_id
     WHERE ci.id = ? AND ci.image_storage_name IS NOT NULL AND o.account_type = 'SUPPLIER' ${ownerClause}`,
    params
  );
  if (!items[0]) throw httpError(404, 'Catalog image not found.');
  res.type(items[0].image_mime_type);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(path.join(getStorageDirectory(), path.basename(items[0].image_storage_name)), (error) => {
    if (error && !res.headersSent) res.status(error.statusCode === 404 ? 404 : 500).json({ error: 'Unable to retrieve catalog image.' });
  });
}));

app.use((req, res) => res.status(404).json({ error: `No route for ${req.method} ${req.path}` }));

app.use((error, req, res, _next) => {
  if (error instanceof multer.MulterError) {
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    const limitMessage = req.path.includes('/supplier/catalog/') ? 'Product image exceeds the 5 MB limit.' : 'Attachment exceeds the 10 MB limit.';
    return res.status(status).json({ error: error.code === 'LIMIT_FILE_SIZE' ? limitMessage : error.message });
  }
  if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That record already exists.' });
  const status = Number(error.status) || 500;
  if (status >= 500) console.error(error);
  res.status(status).json({ error: status === 500 ? 'Request failed. Check the API log and retry.' : error.message });
});

export default app;
