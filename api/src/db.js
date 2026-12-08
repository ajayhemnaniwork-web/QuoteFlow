import 'dotenv/config';
import mysql from 'mysql2/promise';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const databaseName = process.env.DB_NAME || 'quoteflow';
if (!/^[A-Za-z0-9_]+$/.test(databaseName)) {
  throw new Error('DB_NAME may contain only letters, numbers and underscores.');
}
const connectionOptions = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  waitForConnections: true,
  connectionLimit: 10,
  dateStrings: true,
  decimalNumbers: true,
  timezone: 'Z'
};

export const pool = mysql.createPool({ ...connectionOptions, database: databaseName });

export async function initializeDatabase() {
  const connection = await mysql.createConnection({
    ...connectionOptions,
    multipleStatements: true
  });
  try {
    const schema = await readFile(new URL('../sql/schema.sql', import.meta.url), 'utf8');
    const tableSchema = schema.replace(
      /^\s*CREATE DATABASE IF NOT EXISTS quoteflow CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;\s*USE quoteflow;\s*/i,
      ''
    );
    if (tableSchema === schema) throw new Error('Could not locate the schema database header.');
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS \`${databaseName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
       USE \`${databaseName}\`;
       ${tableSchema}`
    );
    const [organizationColumns] = await connection.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'organizations'`,
      [databaseName]
    );
    if (!organizationColumns.some((column) => column.COLUMN_NAME === 'account_type')) {
      await connection.query(
        "ALTER TABLE organizations ADD COLUMN account_type ENUM('CONTRACTOR', 'SUPPLIER') NOT NULL DEFAULT 'CONTRACTOR'"
      );
    }
    const [bidColumns] = await connection.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'bids'`,
      [databaseName]
    );
    const existingBidColumns = new Set(bidColumns.map((column) => column.COLUMN_NAME));
    if (!existingBidColumns.has('organization_id')) {
      await connection.query(
        `ALTER TABLE bids
         ADD COLUMN organization_id BIGINT UNSIGNED NULL,
         ADD INDEX idx_bids_organization (organization_id),
         ADD CONSTRAINT fk_bids_organization FOREIGN KEY (organization_id) REFERENCES organizations(id)`
      );
    }
    if (!existingBidColumns.has('project_location')) {
      await connection.query('ALTER TABLE bids ADD COLUMN project_location VARCHAR(255) NULL');
    }
    const [supplierColumns] = await connection.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'suppliers'`,
      [databaseName]
    );
    const existingSupplierColumns = new Set(supplierColumns.map((column) => column.COLUMN_NAME));
    if (!existingSupplierColumns.has('organization_id')) {
      await connection.query(
        `ALTER TABLE suppliers
         ADD COLUMN organization_id BIGINT UNSIGNED NULL,
         DROP INDEX uq_suppliers_company,
         ADD UNIQUE INDEX uq_suppliers_org_company (organization_id, company_name),
         ADD INDEX idx_suppliers_organization (organization_id),
         ADD CONSTRAINT fk_suppliers_organization FOREIGN KEY (organization_id) REFERENCES organizations(id)`
      );
    }
    if (!existingSupplierColumns.has('supplier_profile_id')) {
      await connection.query(
        `ALTER TABLE suppliers
         ADD COLUMN supplier_profile_id BIGINT UNSIGNED NULL,
         ADD UNIQUE INDEX uq_suppliers_org_profile (organization_id, supplier_profile_id),
         ADD CONSTRAINT fk_suppliers_profile FOREIGN KEY (supplier_profile_id) REFERENCES supplier_profiles(id)`
      );
    }
    const [membershipColumns] = await connection.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'memberships'`,
      [databaseName]
    );
    if (!membershipColumns.some((column) => column.COLUMN_NAME === 'supplier_profile_id')) {
      await connection.query(
        `ALTER TABLE memberships
         ADD COLUMN supplier_profile_id BIGINT UNSIGNED NULL,
         ADD INDEX idx_membership_supplier_profile (supplier_profile_id),
         ADD CONSTRAINT fk_membership_supplier_profile
           FOREIGN KEY (supplier_profile_id) REFERENCES supplier_profiles(id)`
      );
    }
    const [requestColumns] = await connection.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'quote_requests'`,
      [databaseName]
    );
    const existingRequestColumns = new Set(requestColumns.map((column) => column.COLUMN_NAME));
    if (!existingRequestColumns.has('rfq_batch_id')) {
      await connection.query(
        `ALTER TABLE quote_requests
         ADD COLUMN rfq_batch_id BIGINT UNSIGNED NULL,
         ADD INDEX idx_requests_rfq_batch (rfq_batch_id),
         ADD CONSTRAINT fk_requests_rfq_batch
           FOREIGN KEY (rfq_batch_id) REFERENCES rfq_batches(id) ON DELETE SET NULL`
      );
    }
    const rfqColumns = [
      ['scope_description', 'TEXT NULL'],
      ['specification_reference', 'VARCHAR(180) NULL'],
      ['quantity', 'DECIMAL(14, 3) NULL'],
      ['unit_of_measure', 'VARCHAR(50) NULL'],
      ['delivery_location', 'VARCHAR(255) NULL'],
      ['supplier_instructions', 'TEXT NULL'],
      ['not_applicable_json', 'JSON NULL']
    ];
    for (const [columnName, definition] of rfqColumns) {
      if (!existingRequestColumns.has(columnName)) {
        await connection.query(`ALTER TABLE quote_requests ADD COLUMN ${columnName} ${definition}`);
      }
    }
    const [quoteColumns] = await connection.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'quotes'`,
      [databaseName]
    );
    const existingQuoteColumns = new Set(quoteColumns.map((column) => column.COLUMN_NAME));
    const quoteApprovalColumns = [
      ['approval_status', "ENUM('PENDING', 'APPROVED', 'REJECTED', 'SUPERSEDED') NOT NULL DEFAULT 'PENDING'"],
      ['approval_note', 'TEXT NULL'],
      ['reviewed_by_user_id', 'BIGINT UNSIGNED NULL'],
      ['reviewed_at', 'DATETIME NULL'],
      ['version', 'INT UNSIGNED NOT NULL DEFAULT 0']
    ];
    for (const [columnName, definition] of quoteApprovalColumns) {
      if (!existingQuoteColumns.has(columnName)) {
        await connection.query(`ALTER TABLE quotes ADD COLUMN ${columnName} ${definition}`);
      }
    }
    if (!existingQuoteColumns.has('reviewed_by_user_id')) {
      await connection.query(
        'ALTER TABLE quotes ADD CONSTRAINT fk_quotes_reviewer FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id)'
      );
    }
    const [activityColumns] = await connection.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'activities'
         AND COLUMN_NAME IN ('manager_notified', 'manager_review_flagged')`,
      [databaseName]
    );
    const columnNames = activityColumns.map((column) => column.COLUMN_NAME);
    if (columnNames.includes('manager_notified') && !columnNames.includes('manager_review_flagged')) {
      await connection.query(
        'ALTER TABLE activities CHANGE COLUMN manager_notified manager_review_flagged BOOLEAN NOT NULL DEFAULT FALSE'
      );
    }
  } finally {
    await connection.end();
  }
}

export async function closeDatabase() {
  await pool.end();
}

export function getStorageDirectory() {
  return fileURLToPath(new URL('../storage/', import.meta.url));
}
