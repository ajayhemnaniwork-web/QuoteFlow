import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { hashPassword, hashToken } from '../src/auth.js';
import app from '../src/app.js';
import { closeDatabase, getStorageDirectory, initializeDatabase, pool } from '../src/db.js';

process.env.QUOTE_FLOW_DISABLE_EMAIL = '1';

test('MySQL API acceptance workflow', { skip: process.env.QUOTE_FLOW_DB_TESTS !== '1' }, async () => {
  await initializeDatabase();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
  const suffix = String(Date.now());
  const testSuppliers = [
    `QF Test Default ${suffix}`,
    `QF Test Vendor ${suffix}`,
    `QF Test Task ${suffix}`,
    `QF Test Import ${suffix}`,
    `QF Test Portal ${suffix}`,
    `QF Test Batch One ${suffix}`,
    `QF Test Batch Two ${suffix}`
  ];
  const testEmail = `qf-test-${suffix}@example.test`;
  const signupOrganizationIds = [];
  const signupUserIds = [];
  const supplierUserIds = [];
  const tenantBidIds = [];
  const batchSupplierIds = [];
  let marketplaceProfileId;
  let organizationId;
  let otherOrganizationId;
  let userId;
  let bidId;
  let foreignBidId;
  let signupAttemptStartId;
  let authCookie = '';

  async function request(route, method = 'GET', body, cookie = authCookie) {
    const options = { method };
    options.headers = {};
    if (cookie) options.headers.Cookie = cookie;
    if (body instanceof FormData) options.body = body;
    else if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    const response = await fetch(`${baseUrl}${route}`, options);
    const newCookie = response.headers.get('set-cookie')?.split(';', 1)[0];
    if (newCookie) authCookie = newCookie;
    const data = response.headers.get('content-type')?.includes('application/json')
      ? await response.json()
      : await response.text();
    return { status: response.status, data };
  }

  function dateFromToday(offset) {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  }

  try {
    const [organization] = await pool.execute('INSERT INTO organizations (name) VALUES (?)', [`QF Acceptance ${suffix}`]);
    organizationId = organization.insertId;
    const [user] = await pool.execute(
      'INSERT INTO users (email, display_name, password_hash) VALUES (?, ?, ?)',
      [testEmail, 'Acceptance Owner', await hashPassword('IntegrationPassword2026!')]
    );
    userId = user.insertId;
    await pool.execute(
      "INSERT INTO memberships (organization_id, user_id, role) VALUES (?, ?, 'OWNER_MANAGER')",
      [organizationId, userId]
    );

    assert.deepEqual((await request('/health')).data, { status: 'ok', database: 'connected' });
    assert.equal((await request('/bids', 'GET', undefined, '')).status, 401);
    const login = await request('/auth/login', 'POST', { email: testEmail, password: 'IntegrationPassword2026!' }, '');
    assert.equal(login.status, 200);
    assert.equal(login.data.user.role, 'OWNER_MANAGER');
    const bids = await request('/bids');
    assert.equal(bids.data.bids.length, 0);
    assert.equal((await request('/bids', 'POST', { project_name: 'Missing deadline', owner_name: 'Estimator' })).status, 400);

    const createdBid = await request('/bids', 'POST', {
      project_name: `QF acceptance ' ; DROP TABLE bids;-- ${suffix}`,
      bid_deadline: dateFromToday(30),
      owner_name: 'Alex Morgan'
    });
    assert.equal(createdBid.status, 201);
    bidId = createdBid.data.bid.id;
    assert.match(createdBid.data.bid.bid_number, /^QF-\d{4}-[A-Z0-9]{6}$/);
    const updatedBid = await request(`/bids/${bidId}`, 'PATCH', {
      project_name: `QF Edited Bid ${suffix}`,
      project_location: 'Seattle, Washington',
      bid_deadline: dateFromToday(30),
      owner_name: 'Jordan Lee',
      version: createdBid.data.bid.version
    });
    assert.equal(updatedBid.status, 200);
    assert.equal(updatedBid.data.bid.project_name, `QF Edited Bid ${suffix}`);
    assert.equal(updatedBid.data.bid.owner_name, 'Jordan Lee');
    assert.equal(updatedBid.data.bid.version, 1);
    assert.equal((await request(`/bids/${bidId}`, 'PATCH', {
      project_name: 'Stale update',
      version: createdBid.data.bid.version
    })).status, 409);
    assert.equal((await request(`/bids/${bidId}`, 'PATCH', {
      owner_name: '',
      version: updatedBid.data.bid.version
    })).status, 400);
    const initialBidEvents = await request(`/bids/${bidId}/events`);
    assert.deepEqual(initialBidEvents.data.events.map((event) => event.event_type).sort(), ['CREATED', 'UPDATED']);
    assert.equal(initialBidEvents.data.events[0].actor_name, 'Acceptance Owner');
    const [foreignOrganization] = await pool.execute('INSERT INTO organizations (name) VALUES (?)', [`QF Foreign ${suffix}`]);
    otherOrganizationId = foreignOrganization.insertId;
    const [foreignBid] = await pool.execute(
      'INSERT INTO bids (organization_id, bid_number, project_name, bid_deadline, owner_name) VALUES (?, ?, ?, ?, ?)',
      [otherOrganizationId, `QF-FOREIGN-${suffix}`, 'Private competitor bid', dateFromToday(30), 'Someone Else']
    );
    foreignBidId = foreignBid.insertId;
    assert.equal((await request(`/bids/${foreignBidId}/requests`)).status, 404);
    const planDocumentForm = new FormData();
    planDocumentForm.append('file', new Blob(['project drawing'], { type: 'application/pdf' }), 'project-plan.pdf');
    planDocumentForm.append('category', 'Plans');
    planDocumentForm.append('revision', 'Rev 1');
    planDocumentForm.append('supplier_access', 'true');
    const uploadedPlan = await request(`/bids/${bidId}/documents`, 'POST', planDocumentForm);
    assert.equal(uploadedPlan.status, 201);
    const planDocumentId = uploadedPlan.data.document_id;
    const planRoom = await request(`/bids/${bidId}/documents`);
    assert.equal(planRoom.status, 200);
    assert.equal(planRoom.data.documents.length, 1);
    assert.equal(planRoom.data.documents[0].supplier_access, 1);
    assert.deepEqual(planRoom.data.events, []);
    assert.equal((await request(`/bids/${bidId}/documents/${planDocumentId}/view`)).data, 'project drawing');
    assert.equal((await request(`/bids/${bidId}/documents`)).data.events[0].event_type, 'VIEWED');
    assert.equal((await request(`/bids/${bidId}/documents/${planDocumentId}/download`)).data, 'project drawing');
    assert.equal((await request(`/bids/${foreignBidId}/documents/${planDocumentId}/download`)).status, 404);

    const defaultRequest = await request('/requests', 'POST', {
      bid_id: bidId,
      package_name: 'Default buffer',
      supplier_name: testSuppliers[0],
      owner_name: 'Alex Morgan'
    });
    assert.equal(defaultRequest.status, 201);
    assert.equal(defaultRequest.data.request.requested_due_date, dateFromToday(28));
    assert.equal((await request(`/bids/${bidId}`, 'PATCH', {
      bid_deadline: dateFromToday(27),
      version: updatedBid.data.bid.version
    })).status, 400);

    const due = dateFromToday(-1);
    assert.equal((await request('/requests', 'POST', {
      bid_id: bidId,
      package_name: 'After bid deadline',
      supplier_name: 'Rejected test supplier',
      owner_name: 'Alex Morgan',
      requested_due_date: dateFromToday(30)
    })).status, 400);

    const createdRequest = await request('/requests', 'POST', {
      bid_id: bidId,
      package_name: 'Critical HVAC',
      supplier_name: testSuppliers[1],
      owner_name: 'Alex Morgan',
      requested_due_date: due,
      critical: true,
      sent: true
    });
    assert.equal(createdRequest.status, 201);
    const requestId = createdRequest.data.request.id;
    assert.equal(createdRequest.data.request.status, 'SENT');
    assert.equal((await request('/requests', 'POST', {
      bid_id: bidId,
      package_name: 'Critical HVAC',
      supplier_name: testSuppliers[1],
      owner_name: 'Alex Morgan',
      requested_due_date: due
    })).status, 409);

    const reassigned = await request(`/requests/${requestId}/owner`, 'PATCH', {
      owner_name: 'Jordan Lee',
      version: 0
    });
    assert.equal(reassigned.status, 200);
    assert.equal((await request(`/requests/${requestId}/owner`, 'PATCH', {
      owner_name: 'Taylor Brooks',
      version: 0
    })).status, 409);

    const promised = await request(`/requests/${requestId}/activities`, 'POST', {
      type: 'CALL',
      outcome: 'Supplier committed',
      notes: 'Quote promised for tomorrow.',
      promised_date: dateFromToday(1),
      next_action: 'Call if quote is not received',
      next_action_date: due,
      version: 1
    });
    assert.equal(promised.status, 201);
    assert.equal(promised.data.request.status, 'PROMISED');
    const escalation = await request(`/requests/${requestId}/activities`, 'POST', {
      type: 'ESCALATION',
      notes: 'Critical quote remains outstanding.',
      version: 2
    });
    assert.equal(escalation.status, 201);
    assert.equal(escalation.data.manager_review_flagged, true);
    const tasks = await request('/tasks?owner=Jordan%20Lee');
    assert.ok(tasks.data.tasks.some((task) => task.request_id === requestId && task.overdue));

    const invalidPlug = await request(`/requests/${requestId}/plugs`, 'POST', {
      amount: 2500,
      estimate_line: 'HVAC allowance',
      source: 'Comparable project',
      version: 3
    });
    assert.equal(invalidPlug.status, 400);
    const plug = await request(`/requests/${requestId}/plugs`, 'POST', {
      amount: 2500,
      estimate_line: 'HVAC allowance',
      assumption: 'Use last project budget price.',
      source: 'Comparable project',
      risk_level: 'HIGH',
      version: 3
    });
    assert.equal(plug.status, 201);

    const form = new FormData();
    form.append('file', new Blob(['sample quotation'], { type: 'application/pdf' }), 'supplier-quote.pdf');
    const attachment = await request(`/requests/${requestId}/attachments`, 'POST', form);
    assert.equal(attachment.status, 201);
    const download = await request(`/attachments/${attachment.data.attachment.id}/download`);
    assert.equal(download.data, 'sample quotation');

    const quote = await request(`/requests/${requestId}/quotes`, 'POST', {
      amount: 2000,
      currency: 'USD',
      taxes: 100,
      freight: 50,
      exclusions: 'Controls excluded',
      delivery_terms: 'FOB destination',
      received_at: dateFromToday(0),
      version: 5
    });
    assert.equal(quote.status, 201);
    assert.equal(quote.data.request.status, 'RECEIVED');
    assert.equal(quote.data.quote.is_late, true);
    const workspace = await request(`/bids/${bidId}/requests`);
    const replacedPlug = workspace.data.plugs.find((item) => item.quote_request_id === requestId);
    assert.equal(replacedPlug.status, 'REPLACED');
    assert.equal(Number(replacedPlug.variance), -350);

    const importRows = [
      { package_name: 'Critical HVAC', supplier_name: testSuppliers[1], owner_name: 'Jordan Lee', requested_due_date: due },
      { package_name: 'Imported electrical', supplier_name: testSuppliers[3], owner_name: 'Casey Nguyen', requested_due_date: due },
      { package_name: 'Incomplete', supplier_name: 'Bad date', owner_name: '', requested_due_date: 'not-a-date' }
    ];
    const preview = await request('/import/preview', 'POST', { bid_id: bidId, rows: importRows });
    assert.equal(preview.status, 200);
    assert.equal(preview.data.valid_count, 1);
    assert.equal(preview.data.duplicate_count, 1);
    assert.equal(preview.data.invalid_count, 1);
    const imported = await request('/import/bulk', 'POST', {
      bid_id: bidId,
      rows: [{ ...importRows[1], critical: true }]
    });
    assert.equal(imported.status, 201);
    assert.equal(imported.data.imported_count, 1);

    const taskRequest = await request('/requests', 'POST', {
      bid_id: bidId,
      package_name: 'Fire alarm testing',
      supplier_name: testSuppliers[2],
      owner_name: 'Jordan Lee',
      requested_due_date: due
    });
    assert.equal(taskRequest.status, 201);
    const scheduled = await request(`/requests/${taskRequest.data.request.id}/activities`, 'POST', {
      type: 'CALL',
      notes: 'No answer.',
      next_action: 'Call supplier again',
      next_action_date: due,
      version: 0
    });
    assert.equal(scheduled.status, 201);
    const dueTasks = await request('/tasks?owner=Jordan%20Lee');
    const task = dueTasks.data.tasks.find((item) => item.request_id === taskRequest.data.request.id);
    assert.ok(task);
    assert.equal((await request(`/requests/${task.request_id}/activities`, 'POST', {
      type: 'NOTE',
      notes: 'Follow-up task completed.',
      complete_task: true,
      version: task.version
    })).status, 201);
    const remainingTasks = await request('/tasks');
    assert.ok(!remainingTasks.data.tasks.some((item) => item.request_id === task.request_id));

    const portalRequest = await request('/requests', 'POST', {
      bid_id: bidId,
      package_name: 'Supplier portal package',
      supplier_name: testSuppliers[4],
      email: `portal-${suffix}@example.test`,
      owner_name: 'Jordan Lee',
      requested_due_date: due,
      scope_description: 'Supply and commission the specified fire alarm system.',
      specification_reference: 'FA-104',
      quantity: 12,
      unit_of_measure: 'EA',
      delivery_location: 'Project site, loading dock B',
      supplier_instructions: 'Include freight and commissioning; list all exclusions.',
      sent: true
    });
    assert.equal(portalRequest.status, 201);
    const portalInvite = await request('/auth/invitations', 'POST', {
      email: `portal-${suffix}@example.test`,
      display_name: 'Portal Supplier',
      role: 'SUPPLIER',
      supplier_id: portalRequest.data.request.supplier_id
    });
    assert.equal(portalInvite.status, 201);
    assert.equal(portalInvite.data.invitation.delivery, 'disabled');
    assert.match(portalInvite.data.invitation.delivery_message, /disabled in this environment/i);
    const inviteToken = new URL(portalInvite.data.invitation.invite_url).searchParams.get('invite');
    const invitationDetails = await request(`/auth/invitations/${inviteToken}`, 'GET', undefined, '');
    assert.equal(invitationDetails.status, 200);
    assert.equal(invitationDetails.data.invitation.email, `portal-${suffix}@example.test`);
    const ownerCookie = authCookie;
    authCookie = '';
    const acceptedInvite = await request('/auth/accept-invitation', 'POST', {
      token: inviteToken,
      display_name: 'Portal Supplier',
      password: 'SupplierPassword2026!'
    });
    assert.equal(acceptedInvite.status, 201);
    supplierUserIds.push(acceptedInvite.data.user.user_id);
    assert.equal(acceptedInvite.data.user.role, 'SUPPLIER');
    const supplierRequests = await request('/supplier/requests');
    assert.equal(supplierRequests.status, 200);
    assert.equal(supplierRequests.data.requests.length, 1);
    assert.equal(supplierRequests.data.requests[0].id, portalRequest.data.request.id);
    assert.equal(supplierRequests.data.requests[0].scope_description, 'Supply and commission the specified fire alarm system.');
    assert.equal(supplierRequests.data.requests[0].specification_reference, 'FA-104');
    assert.equal(supplierRequests.data.requests[0].quantity, 12);
    assert.equal(supplierRequests.data.requests[0].unit_of_measure, 'EA');
    assert.equal(supplierRequests.data.requests[0].delivery_location, 'Project site, loading dock B');
    assert.equal(supplierRequests.data.requests[0].supplier_instructions, 'Include freight and commissioning; list all exclusions.');
    assert.equal(Object.hasOwn(supplierRequests.data.requests[0], 'owner_name'), false);
    assert.equal(Object.hasOwn(supplierRequests.data, 'plugs'), false);
    assert.equal((await request('/bids')).status, 403);
    assert.equal((await request('/bids?status=ARCHIVED')).status, 403);
    const supplierDocuments = await request('/supplier/documents');
    assert.equal(supplierDocuments.status, 200);
    assert.ok(supplierDocuments.data.documents.some((document) => Number(document.id) === Number(planDocumentId)));
    assert.equal((await request(`/supplier/documents/${planDocumentId}/view`)).data, 'project drawing');
    assert.equal((await request(`/supplier/documents/${planDocumentId}/download`)).data, 'project drawing');
    assert.equal((await request(`/supplier/requests/${requestId}/quote`, 'POST', { amount: 10, version: 0 })).status, 404);
    const submittedQuote = await request(`/supplier/requests/${portalRequest.data.request.id}/quote`, 'POST', {
      amount: 18450,
      currency: 'USD',
      taxes: 900,
      freight: 250,
      installation: 0,
      exclusions: 'Crane rental excluded',
      delivery_terms: 'FOB destination',
      version: portalRequest.data.request.version
    });
    assert.equal(submittedQuote.status, 201);
    assert.equal(submittedQuote.data.status, 'RECEIVED');
    assert.equal((await request('/supplier/requests')).data.quotes[0].source, 'Supplier portal');
    assert.equal((await request('/auth/accept-invitation', 'POST', { token: inviteToken })).status, 400);
    authCookie = ownerCookie;
    const internalWorkspace = await request(`/bids/${bidId}/requests`);
    assert.ok(internalWorkspace.data.quotes.some((item) => item.source === 'Supplier portal'));

    for (const [index, companyName] of testSuppliers.slice(5).entries()) {
      const [supplier] = await pool.execute(
        'INSERT INTO suppliers (organization_id, company_name, contact_name, email) VALUES (?, ?, ?, ?)',
        [organizationId, companyName, `Batch Contact ${index + 1}`, `batch-${index + 1}-${suffix}@example.test`]
      );
      batchSupplierIds.push(supplier.insertId);
    }
    const incompleteBatchRfq = await request('/rfqs', 'POST', {
      bid_id: bidId,
      supplier_ids: [batchSupplierIds[0]],
      owner_name: 'Alex Morgan',
      requested_due_date: dateFromToday(7),
      items: [{ package_name: `Incomplete checklist ${suffix}` }]
    });
    assert.equal(incompleteBatchRfq.status, 400);
    assert.match(incompleteBatchRfq.data.error, /scope details/i);
    const batchRfq = await request('/rfqs', 'POST', {
      bid_id: bidId,
      supplier_ids: batchSupplierIds,
      owner_name: 'Alex Morgan',
      requested_due_date: dateFromToday(7),
      items: [
        {
          package_name: `Batch equipment ${suffix}`,
          scope_description: 'Supply and commission equipment.',
          quantity: 3,
          unit_of_measure: 'EA',
          delivery_location: 'Project receiving dock.',
          supplier_instructions: 'Include applicable tax, freight and installation.',
          not_applicable: { specification_reference: 'No separate drawing reference is available for this equipment.' },
          critical: true
        },
        {
          package_name: `Batch controls ${suffix}`,
          specification_reference: 'E-204',
          quantity: 1,
          unit_of_measure: 'LOT',
          supplier_instructions: 'Include applicable tax, freight and installation.',
          not_applicable: {
            scope_description: 'The specification reference fully defines this package.',
            delivery_location: 'Delivery location will be confirmed before award.'
          }
        }
      ]
    });
    assert.equal(batchRfq.status, 201);
    assert.equal(batchRfq.data.rfq.item_count, 2);
    assert.equal(batchRfq.data.rfq.supplier_count, 2);
    assert.equal(batchRfq.data.deliveries.length, 2);
    assert.ok(batchRfq.data.deliveries.every((delivery) => delivery.status === 'disabled'));
    assert.ok(batchRfq.data.deliveries.every((delivery) => delivery.portal_url.includes('?invite=')));
    const rfqBatchId = batchRfq.data.rfq.id;
    const [batchRows] = await pool.execute(
      'SELECT * FROM quote_requests WHERE rfq_batch_id = ? ORDER BY supplier_id, id',
      [rfqBatchId]
    );
    assert.equal(batchRows.length, 4);
    assert.ok(batchRows.every((row) => row.status === 'NOT_SENT' && row.sent_at === null));
    assert.equal(Number(batchRows[0].quantity), 3);
    const savedNotApplicable = typeof batchRows[0].not_applicable_json === 'string'
      ? JSON.parse(batchRows[0].not_applicable_json)
      : batchRows[0].not_applicable_json;
    assert.deepEqual(savedNotApplicable, {
      specification_reference: 'No separate drawing reference is available for this equipment.'
    });
    assert.equal((await request('/rfqs', 'POST', {
      bid_id: bidId,
      supplier_ids: [batchSupplierIds[0]],
      owner_name: 'Alex Morgan',
      requested_due_date: dateFromToday(7),
      items: [{
        package_name: `Batch equipment ${suffix}`,
        scope_description: 'Equipment',
        specification_reference: 'N/A reference',
        quantity: 1,
        unit_of_measure: 'EA',
        delivery_location: 'Project site',
        supplier_instructions: 'Include taxes.',
      }]
    })).status, 409);

    await pool.execute(
      `UPDATE quote_requests SET status = 'SENT', sent_at = CURRENT_TIMESTAMP
       WHERE rfq_batch_id = ? AND supplier_id = ?`,
      [rfqBatchId, batchSupplierIds[0]]
    );
    const batchInviteToken = new URL(batchRfq.data.deliveries[0].portal_url).searchParams.get('invite');
    authCookie = '';
    const batchInvite = await request('/auth/accept-invitation', 'POST', {
      token: batchInviteToken,
      display_name: 'Batch Supplier',
      password: 'BatchSupplierPassword2026!'
    });
    assert.equal(batchInvite.status, 201);
    supplierUserIds.push(batchInvite.data.user.user_id);
    const batchPortal = await request('/supplier/requests');
    assert.equal(batchPortal.status, 200);
    assert.equal(batchPortal.data.requests.length, 2);
    assert.ok(batchPortal.data.requests.every((item) => Number(item.rfq_batch_id) === Number(rfqBatchId)));
    assert.deepEqual(batchPortal.data.requests.map((item) => item.package_name), [
      `Batch equipment ${suffix}`,
      `Batch controls ${suffix}`
    ]);
    assert.equal(
      batchPortal.data.requests.find((item) => item.package_name === `Batch controls ${suffix}`).not_applicable_reasons.scope_description,
      'The specification reference fully defines this package.'
    );
    const acknowledgedBatch = await request(`/supplier/rfqs/${rfqBatchId}/acknowledge`, 'POST', {});
    assert.equal(acknowledgedBatch.status, 200);
    assert.equal(acknowledgedBatch.data.updated_count, 2);
    assert.ok((await request('/supplier/requests')).data.requests.every((item) => item.status === 'ACKNOWLEDGED'));
    authCookie = ownerCookie;

    const [lastSignupAttempt] = await pool.query('SELECT MAX(id) AS last_id FROM signup_attempts');
    signupAttemptStartId = Number(lastSignupAttempt[0].last_id || 0);
    const firstSignup = await request('/auth/signup', 'POST', {
      company_name: `QF Customer One ${suffix}`,
      display_name: 'Customer One Owner',
      email: `customer-one-${suffix}@example.test`,
      password: 'CustomerOnePassword2026!'
    }, '');
    assert.equal(firstSignup.status, 201);
    assert.equal(firstSignup.data.user.role, 'OWNER_MANAGER');
    signupOrganizationIds.push(firstSignup.data.user.organization_id);
    signupUserIds.push(firstSignup.data.user.user_id);
    const firstCompanyCookie = authCookie;
    const firstCompanyBid = await request('/bids', 'POST', {
      project_name: 'Customer One Private Bid',
      project_location: `QFRegion${suffix}`,
      bid_deadline: dateFromToday(30),
      owner_name: 'Customer One Owner'
    });
    assert.equal(firstCompanyBid.status, 201);
    tenantBidIds.push(firstCompanyBid.data.bid.id);
    assert.equal(firstCompanyBid.data.bid.project_location, `QFRegion${suffix}`);

    const marketplaceVendor = `QF Marketplace Vendor ${suffix}`;
    const marketplaceEmail = `marketplace-${suffix}@example.test`;
    const supplierSignup = await request('/auth/signup', 'POST', {
      company_name: marketplaceVendor,
      display_name: 'Marketplace Supplier',
      email: marketplaceEmail,
      password: 'MarketplacePassword2026!',
      signup_role: 'SUPPLIER',
      location_city: 'Seattle',
      location_region: 'Washington',
      country_code: 'US',
      applicable_tax_rate: 8.5,
      service_areas: [`QFRegion${suffix}`]
    }, '');
    assert.equal(supplierSignup.status, 201);
    assert.equal(supplierSignup.data.user.role, 'SUPPLIER');
    assert.ok(supplierSignup.data.user.supplier_profile_id);
    signupOrganizationIds.push(supplierSignup.data.user.organization_id);
    supplierUserIds.push(supplierSignup.data.user.user_id);
    marketplaceProfileId = supplierSignup.data.user.supplier_profile_id;
    const supplierAccountCookie = authCookie;
    const savedProfile = await request('/supplier/profile', 'GET');
    assert.equal(savedProfile.status, 200);
    assert.deepEqual(savedProfile.data.profile.service_areas, [`QFRegion${suffix}`]);
    const catalogItem = await request('/supplier/catalog', 'POST', {
      item_name: `HVAC catalog ${suffix}`,
      description: 'Commercial HVAC equipment and air handling units.',
      unit_of_measure: 'EA',
      price: '',
      currency: 'USD',
      tax_rate: 8.5
    });
    assert.equal(catalogItem.status, 201);
    const catalogImage = new FormData();
    catalogImage.append('file', new Blob(['sample image'], { type: 'image/png' }), 'hvac.png');
    assert.equal((await request(`/supplier/catalog/${catalogItem.data.item_id}/image`, 'POST', catalogImage)).status, 201);
    const savedCatalog = await request('/supplier/profile', 'GET');
    assert.equal(savedCatalog.data.catalog[0].price, null);
    assert.ok(savedCatalog.data.catalog[0].image_url);

    authCookie = firstCompanyCookie;
    const matchPreview = await request('/suppliers/match', 'POST', {
      bid_id: firstCompanyBid.data.bid.id,
      items: [{ package_name: `HVAC catalog ${suffix}`, scope_description: 'Commercial HVAC equipment' }]
    });
    assert.equal(matchPreview.status, 200);
    assert.ok(matchPreview.data.suppliers.some((profile) => Number(profile.profile_id) === Number(marketplaceProfileId)));
    const matchedRfq = await request('/rfqs', 'POST', {
      bid_id: firstCompanyBid.data.bid.id,
      selection_mode: 'MATCHING',
      owner_name: 'Customer One Owner',
      requested_due_date: dateFromToday(7),
      items: [{
        package_name: `HVAC catalog ${suffix}`,
        scope_description: 'Commercial HVAC equipment',
        supplier_instructions: 'Include tax, freight and installation.',
        not_applicable: {
          specification_reference: 'No separate specification reference is available.',
          quantity_and_unit: 'Provide a complete package price.',
          delivery_location: 'The project site is the delivery location.'
        }
      }]
    });
    assert.equal(matchedRfq.status, 201);
    assert.ok(matchedRfq.data.rfq.supplier_count >= 1);
    assert.ok(matchedRfq.data.deliveries.some((delivery) => delivery.email === marketplaceEmail));
    const [matchedRequests] = await pool.execute(
      `SELECT qr.id, qr.version, qr.rfq_batch_id, qr.supplier_id
       FROM quote_requests qr JOIN suppliers s ON s.id = qr.supplier_id
       WHERE qr.rfq_batch_id = ? AND s.supplier_profile_id = ?`,
      [matchedRfq.data.rfq.id, marketplaceProfileId]
    );
    assert.equal(matchedRequests.length, 1);
    await pool.execute(
      "UPDATE quote_requests SET status = 'SENT', sent_at = CURRENT_TIMESTAMP WHERE id = ?",
      [matchedRequests[0].id]
    );

    authCookie = supplierAccountCookie;
    const marketplaceRequests = await request('/supplier/requests');
    assert.ok(marketplaceRequests.data.requests.some((item) => Number(item.id) === Number(matchedRequests[0].id)));
    assert.equal(
      marketplaceRequests.data.requests.find((item) => Number(item.id) === Number(matchedRequests[0].id)).not_applicable_reasons.quantity_and_unit,
      'Provide a complete package price.'
    );
    const firstSupplierQuote = await request(`/supplier/requests/${matchedRequests[0].id}/quote`, 'POST', {
      amount: 12500,
      currency: 'USD',
      taxes: 1000,
      freight: 250,
      installation: 0,
      version: matchedRequests[0].version
    });
    assert.equal(firstSupplierQuote.status, 201);
    authCookie = firstCompanyCookie;
    assert.equal((await request(`/bids/${firstCompanyBid.data.bid.id}/report`)).status, 409);
    const approvedQuote = await request(`/quotes/${firstSupplierQuote.data.quote.id}/approval`, 'POST', {
      status: 'APPROVED',
      version: firstSupplierQuote.data.quote.version
    });
    assert.equal(approvedQuote.status, 200);
    assert.equal((await request(`/bids/${firstCompanyBid.data.bid.id}/report`)).data.items.length, 1);

    authCookie = supplierAccountCookie;
    const revisedQuote = await request(`/supplier/requests/${matchedRequests[0].id}/quote`, 'POST', {
      amount: 13000,
      currency: 'USD',
      taxes: 1040,
      freight: 250,
      installation: 0,
      version: firstSupplierQuote.data.quote.version + 1
    });
    assert.equal(revisedQuote.status, 201);
    authCookie = firstCompanyCookie;
    assert.equal((await request(`/bids/${firstCompanyBid.data.bid.id}/report`)).status, 409);
    assert.equal((await request(`/quotes/${revisedQuote.data.quote.id}/approval`, 'POST', {
      status: 'APPROVED',
      version: revisedQuote.data.quote.version
    })).status, 200);
    const approvedReport = await request(`/bids/${firstCompanyBid.data.bid.id}/report`);
    assert.equal(approvedReport.status, 200);
    assert.equal(approvedReport.data.items.length, 1);
    const csvReport = await request(`/bids/${firstCompanyBid.data.bid.id}/report.csv`);
    assert.match(csvReport.data, /HVAC catalog/);
    const pdfReport = await request(`/bids/${firstCompanyBid.data.bid.id}/report.pdf`);
    assert.match(pdfReport.data, /^%PDF-1\.4/);

    const duplicatedBid = await request(`/bids/${firstCompanyBid.data.bid.id}/duplicate`, 'POST', {
      project_name: 'Customer One Bid Copy',
      bid_deadline: dateFromToday(45),
      owner_name: 'Customer One Owner'
    });
    assert.equal(duplicatedBid.status, 201);
    assert.equal(duplicatedBid.data.copied_request_count, 1);
    tenantBidIds.push(duplicatedBid.data.bid.id);
    const duplicatedWorkspace = await request(`/bids/${duplicatedBid.data.bid.id}/requests`);
    assert.equal(duplicatedWorkspace.data.requests.length, 1);
    assert.equal(duplicatedWorkspace.data.requests[0].status, 'NOT_SENT');
    assert.equal(duplicatedWorkspace.data.requests[0].sent_at, null);
    assert.equal(duplicatedWorkspace.data.quotes.length, 0);
    assert.equal(duplicatedWorkspace.data.activities.length, 1);
    assert.equal((await request(`/bids/${duplicatedBid.data.bid.id}/report`)).status, 409);
    const archivedBid = await request(`/bids/${duplicatedBid.data.bid.id}/archive`, 'POST', {
      version: duplicatedBid.data.bid.version
    });
    assert.equal(archivedBid.status, 200);
    assert.equal(archivedBid.data.bid.status, 'ARCHIVED');
    assert.ok((await request('/bids?status=ARCHIVED')).data.bids.some((item) => item.id === duplicatedBid.data.bid.id));
    assert.ok(!(await request('/bids')).data.bids.some((item) => item.id === duplicatedBid.data.bid.id));
    assert.ok((await request(`/bids/${firstCompanyBid.data.bid.id}/events`)).data.events.some((event) => event.event_type === 'DUPLICATED'));
    assert.equal((await request(`/bids/${duplicatedBid.data.bid.id}/reopen`, 'POST', {
      version: duplicatedBid.data.bid.version
    })).status, 409);
    const reopenedBid = await request(`/bids/${duplicatedBid.data.bid.id}/reopen`, 'POST', {
      version: archivedBid.data.bid.version
    });
    assert.equal(reopenedBid.status, 200);
    assert.equal(reopenedBid.data.bid.status, 'ACTIVE');
    const [bidEvents] = await pool.execute(
      'SELECT event_type FROM bid_events WHERE bid_id = ? ORDER BY id',
      [duplicatedBid.data.bid.id]
    );
    assert.deepEqual(bidEvents.map((event) => event.event_type), ['CREATED', 'ARCHIVED', 'REOPENED']);

    const secondSignup = await request('/auth/signup', 'POST', {
      company_name: `QF Customer Two ${suffix}`,
      display_name: 'Customer Two Owner',
      email: `customer-two-${suffix}@example.test`,
      password: 'CustomerTwoPassword2026!'
    }, '');
    assert.equal(secondSignup.status, 201);
    assert.notEqual(secondSignup.data.user.organization_id, firstSignup.data.user.organization_id);
    signupOrganizationIds.push(secondSignup.data.user.organization_id);
    signupUserIds.push(secondSignup.data.user.user_id);
    const secondCompanyBid = await request('/bids', 'POST', {
      project_name: 'Customer Two Private Bid',
      bid_deadline: dateFromToday(30),
      owner_name: 'Customer Two Owner'
    });
    assert.equal(secondCompanyBid.status, 201);
    tenantBidIds.push(secondCompanyBid.data.bid.id);
    const secondCompanyCookie = authCookie;
    const secondPlanForm = new FormData();
    secondPlanForm.append('file', new Blob(['other customer plan'], { type: 'application/pdf' }), 'private-plan.pdf');
    secondPlanForm.append('category', 'Plans');
    secondPlanForm.append('revision', '');
    secondPlanForm.append('supplier_access', 'true');
    const secondPlan = await request(`/bids/${secondCompanyBid.data.bid.id}/documents`, 'POST', secondPlanForm);
    assert.equal(secondPlan.status, 201);
    authCookie = supplierAccountCookie;
    assert.ok(!(await request('/supplier/documents')).data.documents.some((document) => Number(document.bid_id) === Number(secondCompanyBid.data.bid.id)));
    assert.equal((await request(`/supplier/documents/${secondPlan.data.document_id}/download`)).status, 404);
    authCookie = secondCompanyCookie;
    assert.deepEqual(
      (await request('/bids', 'GET', undefined, firstCompanyCookie)).data.bids.map((item) => item.id),
      [firstCompanyBid.data.bid.id, duplicatedBid.data.bid.id]
    );
    assert.deepEqual((await request('/bids', 'GET', undefined, secondCompanyCookie)).data.bids.map((item) => item.id), [secondCompanyBid.data.bid.id]);
    assert.equal((await request(`/bids/${secondCompanyBid.data.bid.id}/requests`, 'GET', undefined, firstCompanyCookie)).status, 404);
    assert.equal((await request(`/bids/${firstCompanyBid.data.bid.id}/events`, 'GET', undefined, secondCompanyCookie)).status, 404);
  } finally {
    const cleanupBidIds = [...tenantBidIds, bidId].filter(Boolean);
    if (cleanupBidIds.length) {
      const placeholders = cleanupBidIds.map(() => '?').join(',');
      const [documents] = await pool.query(
        `SELECT storage_name FROM bid_documents WHERE bid_id IN (${placeholders})`,
        cleanupBidIds
      );
      for (const document of documents) {
        await unlink(path.join(getStorageDirectory(), path.basename(document.storage_name))).catch(() => {});
      }
    }
    for (const tenantBidId of tenantBidIds) await pool.execute('DELETE FROM bids WHERE id = ?', [tenantBidId]);
    if (bidId) {
      const [files] = await pool.execute(
        `SELECT a.storage_name FROM attachments a
         JOIN quote_requests qr ON qr.id = a.quote_request_id WHERE qr.bid_id = ?`,
        [bidId]
      );
      for (const file of files) {
        await unlink(path.join(getStorageDirectory(), path.basename(file.storage_name))).catch(() => {});
      }
      await pool.execute(
        'DELETE FROM plug_estimates WHERE quote_request_id IN (SELECT id FROM quote_requests WHERE bid_id = ?)',
        [bidId]
      );
      await pool.execute('DELETE FROM bids WHERE id = ?', [bidId]);
    }
    if (marketplaceProfileId) {
      const [images] = await pool.execute(
        'SELECT image_storage_name FROM supplier_catalog_items WHERE supplier_profile_id = ? AND image_storage_name IS NOT NULL',
        [marketplaceProfileId]
      );
      for (const image of images) {
        await unlink(path.join(getStorageDirectory(), path.basename(image.image_storage_name))).catch(() => {});
      }
    }
    if (foreignBidId) await pool.execute('DELETE FROM bids WHERE id = ?', [foreignBidId]);
    for (const supplierUserId of supplierUserIds) await pool.execute('DELETE FROM users WHERE id = ?', [supplierUserId]);
    if (organizationId) {
      await pool.execute('DELETE FROM invitations WHERE organization_id = ?', [organizationId]);
      await pool.execute('DELETE FROM suppliers WHERE organization_id = ? AND company_name LIKE ?', [organizationId, `QF Test % ${suffix}`]);
    }
    if (userId) await pool.execute('DELETE FROM users WHERE id = ?', [userId]);
    if (organizationId) await pool.execute('DELETE FROM organizations WHERE id = ?', [organizationId]);
    if (otherOrganizationId) await pool.execute('DELETE FROM organizations WHERE id = ?', [otherOrganizationId]);
    if (marketplaceProfileId) await pool.execute('DELETE FROM suppliers WHERE supplier_profile_id = ?', [marketplaceProfileId]);
    for (const signupOrganizationId of signupOrganizationIds) {
      await pool.execute('DELETE FROM organizations WHERE id = ?', [signupOrganizationId]);
    }
    for (const signupUserId of signupUserIds) await pool.execute('DELETE FROM users WHERE id = ?', [signupUserId]);
    if (signupAttemptStartId !== undefined) {
      await pool.execute(
        'DELETE FROM signup_attempts WHERE id > ? AND ip_hash = ?',
        [signupAttemptStartId, hashToken('127.0.0.1')]
      );
    }
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await closeDatabase();
  }
});
