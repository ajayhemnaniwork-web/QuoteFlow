import { initializeDatabase, pool, closeDatabase } from './db.js';
import { hashPassword } from './auth.js';
import { suggestedDueDate } from './domain.js';

if (process.env.NODE_ENV === 'production') {
  throw new Error('Sample data and local demo accounts cannot be seeded in production.');
}

await initializeDatabase();
try {
  const [organizations] = await pool.query('SELECT id FROM organizations ORDER BY id LIMIT 1');
  let organizationId = organizations[0]?.id;
  if (!organizationId) {
    const [organization] = await pool.execute('INSERT INTO organizations (name) VALUES (?)', ['QuoteFlow Demo']);
    organizationId = organization.insertId;
  }
  await pool.execute('UPDATE bids SET organization_id = ? WHERE organization_id IS NULL', [organizationId]);
  await pool.execute('UPDATE suppliers SET organization_id = ? WHERE organization_id IS NULL', [organizationId]);
  const supplierBrands = ['Northstar', 'Summit', 'Evergreen', 'Pioneer'];
  const supplierCategories = ['Supply', 'Building Products', 'Materials', 'Industrial'];
  const [existing] = await pool.query('SELECT COUNT(*) AS count FROM bids');
  if (Number(existing[0].count) > 0) {
    console.log('Database already has bids; left existing data unchanged.');
  } else {
    const deadline = new Date();
    deadline.setDate(deadline.getDate() + 14);
    const bidDeadline = deadline.toISOString().slice(0, 10);
    const [bidResult] = await pool.execute(
      'INSERT INTO bids (organization_id, bid_number, project_name, bid_deadline, owner_name) VALUES (?, ?, ?, ?, ?)',
      [organizationId, 'QF-DEMO-001', 'Riverside Medical Center Renovation', bidDeadline, 'Alex Morgan']
    );
    const bidId = bidResult.insertId;
    const packages = [
      ['Concrete & rebar', 'HIGH'],
      ['Structural steel', 'HIGH'],
      ['HVAC equipment', 'CRITICAL'],
      ['Electrical gear', 'CRITICAL'],
      ['Plumbing fixtures', 'MEDIUM'],
      ['Roofing systems', 'HIGH'],
      ['Fire protection', 'CRITICAL'],
      ['Elevators', 'CRITICAL'],
      ['Curtain wall', 'HIGH'],
      ['Insulation', 'MEDIUM']
    ];
    const ownerNames = ['Alex Morgan', 'Jordan Lee', 'Taylor Brooks', 'Casey Nguyen'];
    const supplierIds = [];
    for (let index = 0; index < 40; index += 1) {
      const [supplier] = await pool.execute(
        'INSERT INTO suppliers (organization_id, company_name, contact_name, email, phone) VALUES (?, ?, ?, ?, ?)',
        [organizationId, `${supplierBrands[index % supplierBrands.length]} ${supplierCategories[Math.floor(index / supplierBrands.length) % supplierCategories.length]} ${String(index + 1).padStart(2, '0')}`,
          `Contact ${index + 1}`, `quotes${index + 1}@example.test`, `555-01${String(index).padStart(2, '0')}`]
      );
      supplierIds.push(supplier.insertId);
    }

    const dateNow = new Date();
    for (let index = 0; index < 40; index += 1) {
      const packageInfo = packages[Math.floor(index / 4)];
      const isReceived = index < 26;
      const requestedDueDate = isReceived
        ? suggestedDueDate(bidDeadline)
        : index % 2 === 0
          ? new Date(dateNow.getTime() - 86400000 * 2).toISOString().slice(0, 10)
          : suggestedDueDate(bidDeadline);
      const status = isReceived ? 'RECEIVED' : index % 3 === 0 ? 'PROMISED' : 'SENT';
      const ownerName = ownerNames[index % ownerNames.length];
      const [request] = await pool.execute(
        `INSERT INTO quote_requests
          (bid_id, supplier_id, package_name, scope_description, specification_reference, delivery_location,
           supplier_instructions, owner_name, requested_due_date, sent_at, status, critical,
           next_action, next_action_date, supplier_promised_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [bidId, supplierIds[index], packageInfo[0],
          `Provide supplier pricing for ${packageInfo[0]} for the Riverside Medical Center Renovation project. Include the requested scope, material, labor and lead time.`,
          `Bid package ${Math.floor(index / 4) + 1}`, 'Riverside Medical Center jobsite',
          'Include taxes, freight, installation and delivery terms. Clearly identify exclusions and quote validity.',
          ownerName, requestedDueDate, new Date().toISOString().slice(0, 19).replace('T', ' '),
          status, packageInfo[1] === 'CRITICAL', isReceived ? null : 'Call supplier for pricing update',
          isReceived ? null : requestedDueDate, status === 'PROMISED' ? suggestedDueDate(bidDeadline, 1) : null]
      );
      if (isReceived) {
        await pool.execute(
          `INSERT INTO quotes (quote_request_id, amount, currency, taxes, freight, installation, exclusions, delivery_terms, received_at)
           VALUES (?, ?, 'USD', ?, ?, ?, ?, ?, ?)`,
          [request.insertId, 12000 + index * 935, 550 + index * 25, 300, index % 2 ? 750 : 0,
            index % 3 ? 'Premium finish / after-hours work excluded' : null,
            index % 2 ? 'FOB destination' : 'Delivery included',
            new Date(Date.now() - 86400000).toISOString().slice(0, 19).replace('T', ' ')]
        );
      }
      await pool.execute(
        `INSERT INTO activities (quote_request_id, type, outcome, notes, actor_name, created_at)
         VALUES (?, ?, ?, ?, ?, DATE_SUB(CURRENT_TIMESTAMP, INTERVAL ? DAY))`,
        [request.insertId, isReceived ? 'QUOTE' : 'CALL', isReceived ? 'Quote received' : 'Follow-up due',
          isReceived ? 'Supplier quotation recorded.' : index % 3 === 0 ? 'Supplier promised to respond.' : 'Left a message; follow-up required.',
          ownerName, index % 12]
      );
      if (!isReceived && index % 10 === 0) {
        await pool.execute(
          `INSERT INTO plug_estimates (quote_request_id, amount, estimate_line, assumption, source, risk_level)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [request.insertId, 18500 + index * 125, `${packageInfo[0]} — allowance`,
            'Budgetary allowance pending supplier quotation.', 'Recent comparable project pricing', index === 20 ? 'HIGH' : 'MEDIUM']
        );
      }
    }
    console.log('Seeded QF-DEMO-001 with 40 requests, 26 received and 14 outstanding.');
  }
  const [demoSuppliers] = await pool.query(
    `SELECT DISTINCT s.id FROM suppliers s
     JOIN quote_requests qr ON qr.supplier_id = s.id
     JOIN bids b ON b.id = qr.bid_id
     WHERE b.organization_id = ? AND b.bid_number = 'QF-DEMO-001'
     ORDER BY s.id LIMIT 40`,
    [organizationId]
  );
  for (const [index, supplier] of demoSuppliers.entries()) {
    const companyName = `${supplierBrands[index % supplierBrands.length]} ${supplierCategories[Math.floor(index / supplierBrands.length) % supplierCategories.length]} ${String(index + 1).padStart(2, '0')}`;
    await pool.execute('UPDATE suppliers SET company_name = ? WHERE id = ? AND organization_id = ?', [
      companyName, supplier.id, organizationId
    ]);
  }
  await pool.execute(
    `UPDATE quote_requests qr JOIN bids b ON b.id = qr.bid_id
     SET qr.scope_description = CONCAT('Provide supplier pricing for ', qr.package_name,
       ' for the Riverside Medical Center Renovation project. Include the requested scope, material, labor and lead time.'),
       qr.specification_reference = COALESCE(qr.specification_reference, 'Bid package'),
       qr.delivery_location = COALESCE(qr.delivery_location, 'Riverside Medical Center jobsite'),
       qr.supplier_instructions = COALESCE(qr.supplier_instructions,
         'Include taxes, freight, installation and delivery terms. Clearly identify exclusions and quote validity.')
     WHERE b.organization_id = ? AND b.bid_number = 'QF-DEMO-001' AND qr.scope_description IS NULL`,
    [organizationId]
  );
  const [supplierRows] = await pool.query(
    `SELECT qr.supplier_id FROM quote_requests qr
     JOIN bids b ON b.id = qr.bid_id
     WHERE b.organization_id = ? AND qr.sent_at IS NOT NULL AND qr.status IN ('SENT','ACKNOWLEDGED','PROMISED','PARTIAL')
     ORDER BY qr.id LIMIT 1`,
    [organizationId]
  );
  if (!supplierRows[0]) throw new Error('The local demo requires at least one sent supplier request before role accounts can be created.');
  const demoUsers = [
    { email: 'owner@quoteflow.local', name: 'Alex Morgan', role: 'OWNER_MANAGER' },
    { email: 'lead@quoteflow.local', name: 'Jordan Lee', role: 'LEAD_ESTIMATOR' },
    { email: 'estimator@quoteflow.local', name: 'Taylor Brooks', role: 'ESTIMATOR' },
    { email: 'procurement@quoteflow.local', name: 'Casey Nguyen', role: 'PROCUREMENT_COORDINATOR' },
    { email: 'manager@quoteflow.local', name: 'Morgan Patel', role: 'PROCUREMENT_MANAGER' },
    { email: 'supplier@quoteflow.local', name: 'Supplier Demo', role: 'SUPPLIER', supplierId: supplierRows[0].supplier_id }
  ];
  const demoPassword = process.env.DEMO_PASSWORD || 'QuoteFlowDemo2026!';
  for (const demoUser of demoUsers) {
    let [users] = await pool.execute('SELECT id FROM users WHERE email = ?', [demoUser.email]);
    let userId = users[0]?.id;
    if (!userId) {
      const passwordHash = await hashPassword(demoPassword);
      const [created] = await pool.execute(
        'INSERT INTO users (email, display_name, password_hash) VALUES (?, ?, ?)',
        [demoUser.email, demoUser.name, passwordHash]
      );
      userId = created.insertId;
    }
    const [memberships] = await pool.execute(
      'SELECT id FROM memberships WHERE user_id = ? AND organization_id = ?',
      [userId, organizationId]
    );
    if (!memberships[0]) {
      await pool.execute(
        'INSERT INTO memberships (organization_id, user_id, role, supplier_id) VALUES (?, ?, ?, ?)',
        [organizationId, userId, demoUser.role, demoUser.supplierId || null]
      );
    }
  }
  console.log(`Local role accounts are ready. Password: ${demoPassword}`);
} finally {
  await closeDatabase();
}
