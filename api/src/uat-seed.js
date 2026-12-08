import { initializeDatabase, pool, closeDatabase } from './db.js';
import { hashPassword } from './auth.js';

const databaseName = process.env.DB_NAME || 'quoteflow';
const password = process.env.UAT_PASSWORD;

if (process.env.NODE_ENV === 'production') {
  throw new Error('UAT fixtures cannot be seeded in production.');
}
if (databaseName !== 'quoteflow_uat') {
  throw new Error('Set DB_NAME=quoteflow_uat to seed the isolated UAT database.');
}
if (!password || password.length < 12 || password.length > 256) {
  throw new Error('Set UAT_PASSWORD to a test password between 12 and 256 characters.');
}

const internalUsers = [
  { email: 'owner@uat.quoteflow.test', name: 'Alex Morgan', role: 'OWNER_MANAGER' },
  { email: 'lead@uat.quoteflow.test', name: 'Jordan Lee', role: 'LEAD_ESTIMATOR' },
  { email: 'estimator@uat.quoteflow.test', name: 'Taylor Brooks', role: 'ESTIMATOR' },
  { email: 'coordinator@uat.quoteflow.test', name: 'Casey Nguyen', role: 'PROCUREMENT_COORDINATOR' },
  { email: 'manager@uat.quoteflow.test', name: 'Morgan Patel', role: 'PROCUREMENT_MANAGER' }
];
const packages = [
  { name: 'HVAC Equipment', unit: 'lot', critical: true },
  { name: 'Electrical Gear', unit: 'lot', critical: true },
  { name: 'Structural Steel', unit: 'ton', critical: false },
  { name: 'Plumbing Fixtures', unit: 'lot', critical: false }
];
const supplierNames = [
  'Northstar Mechanical', 'Summit Electrical', 'Evergreen Steel', 'Pioneer Plumbing',
  'Cedar Building Supply', 'Harbor Industrial', 'Redwood Mechanical', 'Bluepeak Electric',
  'Lakeside Metals', 'Westline Fixtures'
];

function dateOnly(daysFromToday) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysFromToday);
  return date.toISOString().slice(0, 10);
}

function dateTime(daysAgo) {
  return new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 19).replace('T', ' ');
}

async function createUser(connection, { email, name, role, organizationId, supplierProfileId = null }) {
  const passwordHash = await hashPassword(password);
  const [userResult] = await connection.execute(
    'INSERT INTO users (email, display_name, password_hash) VALUES (?, ?, ?)',
    [email, name, passwordHash]
  );
  const [membershipResult] = await connection.execute(
    `INSERT INTO memberships (organization_id, user_id, role, supplier_profile_id)
     VALUES (?, ?, ?, ?)`,
    [organizationId, userResult.insertId, role, supplierProfileId]
  );
  return { id: userResult.insertId, membershipId: membershipResult.insertId, email, name, role };
}

await initializeDatabase();
const connection = await pool.getConnection();
try {
  const [counts] = await connection.query(
    `SELECT
       (SELECT COUNT(*) FROM organizations) AS organizations,
       (SELECT COUNT(*) FROM users) AS users,
       (SELECT COUNT(*) FROM bids) AS bids,
       (SELECT COUNT(*) FROM suppliers) AS suppliers`
  );
  if (Object.values(counts[0]).some((count) => Number(count) > 0)) {
    throw new Error('The UAT database is not empty. No fixture data was changed.');
  }

  await connection.beginTransaction();
  const [contractorResult] = await connection.execute(
    'INSERT INTO organizations (name, account_type) VALUES (?, ?)',
    ['QuoteFlow UAT Contractor', 'CONTRACTOR']
  );
  const contractorId = contractorResult.insertId;
  const users = [];
  for (const user of internalUsers) {
    users.push(await createUser(connection, { ...user, organizationId: contractorId }));
  }
  const owner = users.find((user) => user.role === 'OWNER_MANAGER');

  const suppliers = [];
  for (const [index, companyName] of supplierNames.entries()) {
    const email = `supplier${String(index + 1).padStart(2, '0')}@uat.quoteflow.test`;
    const [organizationResult] = await connection.execute(
      'INSERT INTO organizations (name, account_type) VALUES (?, ?)',
      [companyName, 'SUPPLIER']
    );
    const [profileResult] = await connection.execute(
      `INSERT INTO supplier_profiles
        (organization_id, contact_name, email, phone, location_city, location_region,
         postal_code, country_code, applicable_tax_rate, is_discoverable)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'US', ?, TRUE)`,
      [organizationResult.insertId, `Contact ${index + 1}`, email, `555-010${index}`,
        'UAT City', 'CA', '90001', 8.25]
    );
    const profileId = profileResult.insertId;
    await connection.execute(
      'INSERT INTO supplier_service_areas (supplier_profile_id, region_name) VALUES (?, ?)',
      [profileId, 'UAT City, CA']
    );
    for (const item of packages) {
      await connection.execute(
        `INSERT INTO supplier_catalog_items
          (supplier_profile_id, item_name, description, unit_of_measure, price, currency, tax_rate)
         VALUES (?, ?, ?, ?, ?, 'USD', ?)`,
        [profileId, item.name, `${companyName} UAT catalog listing for ${item.name}.`,
          item.unit, 1000 + index * 75, 8.25]
      );
    }
    const supplierUser = await createUser(connection, {
      email,
      name: `Supplier Contact ${index + 1}`,
      role: 'SUPPLIER',
      organizationId: organizationResult.insertId,
      supplierProfileId: profileId
    });
    const [supplierResult] = await connection.execute(
      `INSERT INTO suppliers
        (organization_id, supplier_profile_id, company_name, contact_name, email, phone)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [contractorId, profileId, companyName, `Contact ${index + 1}`, email, `555-010${index}`]
    );
    suppliers.push({
      id: supplierResult.insertId,
      profileId,
      companyName,
      email,
      user: supplierUser
    });
  }

  const deadline = dateOnly(14);
  const [bidResult] = await connection.execute(
    `INSERT INTO bids
      (organization_id, bid_number, project_name, project_location, bid_deadline, owner_name)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [contractorId, 'QF-UAT-001', 'Riverside UAT Medical Center', 'UAT City, CA', deadline, owner.name]
  );
  const bidId = bidResult.insertId;
  const outstandingStatuses = [
    'PROMISED', 'SENT', 'PARTIAL', 'ACKNOWLEDGED', 'SENT', 'PROMISED', 'NOT_SENT',
    'SENT', 'ACKNOWLEDGED', 'SENT', 'PROMISED', 'SENT', 'PARTIAL', 'SENT'
  ];
  const requestIds = [];

  for (let index = 0; index < 40; index += 1) {
    const supplierIndex = Math.floor(index / packages.length);
    const packageIndex = index % packages.length;
    const supplier = suppliers[supplierIndex];
    const item = packages[packageIndex];
    const received = index < 26;
    const status = received ? 'RECEIVED' : outstandingStatuses[index - 26];
    const isCritical = !received && index < 30;
    const dueDate = received
      ? dateOnly(-3)
      : index < 32 ? dateOnly(-1) : dateOnly(12);
    const sentAt = status === 'NOT_SENT' ? null : dateTime(5);
    const ownerName = users[index % users.length].name;
    const [requestResult] = await connection.execute(
      `INSERT INTO quote_requests
        (bid_id, supplier_id, package_name, scope_description, specification_reference,
         quantity, unit_of_measure, delivery_location, supplier_instructions, owner_name,
         requested_due_date, sent_at, status, critical, next_action, next_action_date,
         supplier_promised_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [bidId, supplier.id, item.name,
        `Provide ${item.name} pricing for the Riverside UAT Medical Center project.`,
        `UAT-SPEC-${String(packageIndex + 1).padStart(3, '0')}`,
        packageIndex === 2 ? 18 + supplierIndex : 1, item.unit, 'UAT City, CA',
        'Include taxes, freight, lead time, exclusions and quote validity.',
        ownerName, dueDate, sentAt, status, isCritical,
        received ? null : 'Follow up with supplier',
        received ? null : dueDate,
        status === 'PROMISED' ? dateOnly(2) : null]
    );
    const requestId = requestResult.insertId;
    requestIds.push(requestId);

    if (received) {
      const approvalStatus = supplierIndex === 0 ? 'APPROVED' : 'PENDING';
      await connection.execute(
        `INSERT INTO quotes
          (quote_request_id, amount, currency, taxes, freight, installation, exclusions,
           delivery_terms, source, received_at, approval_status, approval_note,
           reviewed_by_user_id, reviewed_at)
         VALUES (?, ?, 'USD', ?, ?, ?, ?, ?, 'UAT fixture', ?, ?, ?, ?, ?)`,
        [requestId, 12000 + index * 925, 700 + index * 20, 350, index % 2 ? 500 : 0,
          index % 3 ? 'After-hours work excluded' : null,
          index % 2 ? 'FOB destination' : 'Delivery included', dateTime(3),
          approvalStatus,
          approvalStatus === 'APPROVED' ? 'Approved UAT baseline quote.' : null,
          approvalStatus === 'APPROVED' ? owner.id : null,
          approvalStatus === 'APPROVED' ? dateTime(2) : null]
      );
      await connection.execute(
        `INSERT INTO activities (quote_request_id, type, outcome, notes, actor_name, created_at)
         VALUES (?, 'QUOTE', 'Quote received', 'UAT supplier quotation recorded.', ?, ?)`,
        [requestId, ownerName, dateTime(3)]
      );
    } else {
      await connection.execute(
        `INSERT INTO activities
          (quote_request_id, type, outcome, notes, actor_name, promised_date, next_action,
           next_action_date, manager_review_flagged, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [requestId, isCritical ? 'ESCALATION' : 'CALL',
          status === 'PROMISED' ? 'Supplier promised a response' : 'Follow-up due',
          'Synthetic activity for bid-day UAT.', ownerName,
          status === 'PROMISED' ? dateOnly(2) : null,
          'Follow up with supplier', dueDate, isCritical, dateTime(index - 26)]
      );
      if (index === 26 || index === 27) {
        await connection.execute(
          `INSERT INTO plug_estimates
            (quote_request_id, amount, estimate_line, assumption, source, risk_level)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [requestId, 18500 + index * 100, `${item.name} allowance`,
            'Budgetary allowance pending a supplier quotation.',
            'Comparable UAT project pricing', isCritical ? 'HIGH' : 'MEDIUM']
        );
      }
    }
  }
  await connection.commit();
  console.log(`Seeded ${databaseName}: 1 contractor, 10 supplier organizations, 40 requests (26 quoted, 14 outstanding), and ${users.length + suppliers.length} login accounts.`);
  console.log('Internal users:', internalUsers.map((user) => user.email).join(', '));
  console.log('Supplier users:', suppliers.map((supplier) => supplier.email).join(', '));
  console.log(`All UAT accounts use the UAT_PASSWORD value supplied to the seed command. Bid: QF-UAT-001 (id ${bidId}); approved baseline quotes: 4.`);
} catch (error) {
  await connection.rollback();
  throw error;
} finally {
  connection.release();
  await closeDatabase();
}
