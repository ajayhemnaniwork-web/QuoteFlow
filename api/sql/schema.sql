CREATE DATABASE IF NOT EXISTS quoteflow CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE quoteflow;

CREATE TABLE IF NOT EXISTS organizations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(180) NOT NULL,
  account_type ENUM('CONTRACTOR', 'SUPPLIER') NOT NULL DEFAULT 'CONTRACTOR',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(254) NOT NULL UNIQUE,
  display_name VARCHAR(120) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS bids (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  organization_id BIGINT UNSIGNED NULL,
  bid_number VARCHAR(32) NOT NULL UNIQUE,
  project_name VARCHAR(180) NOT NULL,
  project_location VARCHAR(255) NULL,
  bid_deadline DATE NOT NULL,
  owner_name VARCHAR(120) NOT NULL,
  status ENUM('ACTIVE', 'AWARDED', 'LOST', 'ARCHIVED') NOT NULL DEFAULT 'ACTIVE',
  version INT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_bids_status_deadline (status, bid_deadline),
  INDEX idx_bids_organization (organization_id),
  CONSTRAINT fk_bids_organization FOREIGN KEY (organization_id) REFERENCES organizations(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS bid_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  bid_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  event_type ENUM('CREATED', 'UPDATED', 'ARCHIVED', 'REOPENED', 'DUPLICATED') NOT NULL,
  details_json JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_bid_event_bid FOREIGN KEY (bid_id) REFERENCES bids(id) ON DELETE CASCADE,
  CONSTRAINT fk_bid_event_user FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX idx_bid_events_bid_time (bid_id, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS bid_documents (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  bid_id BIGINT UNSIGNED NOT NULL,
  uploaded_by BIGINT UNSIGNED NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  storage_name VARCHAR(80) NOT NULL UNIQUE,
  mime_type VARCHAR(120) NOT NULL,
  size_bytes BIGINT UNSIGNED NOT NULL,
  category VARCHAR(80) NOT NULL DEFAULT 'Plans',
  revision VARCHAR(80) NULL,
  supplier_access BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_bid_document_bid FOREIGN KEY (bid_id) REFERENCES bids(id) ON DELETE CASCADE,
  CONSTRAINT fk_bid_document_uploader FOREIGN KEY (uploaded_by) REFERENCES users(id),
  INDEX idx_bid_documents_bid (bid_id, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS bid_document_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  document_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  event_type ENUM('VIEWED', 'DOWNLOADED') NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_bid_document_event_document FOREIGN KEY (document_id) REFERENCES bid_documents(id) ON DELETE CASCADE,
  CONSTRAINT fk_bid_document_event_user FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX idx_bid_document_events_document (document_id, created_at),
  INDEX idx_bid_document_events_user (user_id, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS rfq_batches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  bid_id BIGINT UNSIGNED NOT NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_rfq_batch_bid FOREIGN KEY (bid_id) REFERENCES bids(id) ON DELETE CASCADE,
  CONSTRAINT fk_rfq_batch_creator FOREIGN KEY (created_by) REFERENCES users(id),
  INDEX idx_rfq_batches_bid (bid_id, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS supplier_profiles (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  organization_id BIGINT UNSIGNED NOT NULL UNIQUE,
  contact_name VARCHAR(120) NOT NULL,
  email VARCHAR(254) NOT NULL,
  phone VARCHAR(50) NULL,
  location_city VARCHAR(120) NULL,
  location_region VARCHAR(120) NULL,
  postal_code VARCHAR(24) NULL,
  country_code CHAR(2) NULL,
  applicable_tax_rate DECIMAL(7, 4) NULL,
  is_discoverable BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_supplier_profile_organization FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS supplier_service_areas (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  supplier_profile_id BIGINT UNSIGNED NOT NULL,
  region_name VARCHAR(180) NOT NULL,
  UNIQUE KEY uq_supplier_service_area (supplier_profile_id, region_name),
  CONSTRAINT fk_service_area_profile FOREIGN KEY (supplier_profile_id) REFERENCES supplier_profiles(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS supplier_catalog_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  supplier_profile_id BIGINT UNSIGNED NOT NULL,
  item_name VARCHAR(180) NOT NULL,
  description TEXT NOT NULL,
  unit_of_measure VARCHAR(50) NULL,
  price DECIMAL(14, 2) NULL,
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  tax_rate DECIMAL(7, 4) NULL,
  image_storage_name VARCHAR(80) NULL UNIQUE,
  image_original_name VARCHAR(255) NULL,
  image_mime_type VARCHAR(120) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_supplier_catalog_profile (supplier_profile_id),
  CONSTRAINT fk_catalog_item_profile FOREIGN KEY (supplier_profile_id) REFERENCES supplier_profiles(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS suppliers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  organization_id BIGINT UNSIGNED NULL,
  supplier_profile_id BIGINT UNSIGNED NULL,
  company_name VARCHAR(180) NOT NULL,
  contact_name VARCHAR(120) NULL,
  email VARCHAR(254) NULL,
  phone VARCHAR(50) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_suppliers_org_company (organization_id, company_name),
  UNIQUE KEY uq_suppliers_org_profile (organization_id, supplier_profile_id),
  INDEX idx_suppliers_organization (organization_id),
  CONSTRAINT fk_suppliers_organization FOREIGN KEY (organization_id) REFERENCES organizations(id),
  CONSTRAINT fk_suppliers_profile FOREIGN KEY (supplier_profile_id) REFERENCES supplier_profiles(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS memberships (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  organization_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  role ENUM('OWNER_MANAGER', 'LEAD_ESTIMATOR', 'ESTIMATOR', 'PROCUREMENT_COORDINATOR', 'PROCUREMENT_MANAGER', 'SUPPLIER') NOT NULL,
  supplier_id BIGINT UNSIGNED NULL,
  supplier_profile_id BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_membership_user_org (user_id, organization_id),
  INDEX idx_membership_org_role (organization_id, role),
  INDEX idx_membership_supplier (supplier_id),
  INDEX idx_membership_supplier_profile (supplier_profile_id),
  CONSTRAINT fk_membership_organization FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_membership_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_membership_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  CONSTRAINT fk_membership_supplier_profile FOREIGN KEY (supplier_profile_id) REFERENCES supplier_profiles(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS invitations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  organization_id BIGINT UNSIGNED NOT NULL,
  email VARCHAR(254) NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  role ENUM('OWNER_MANAGER', 'LEAD_ESTIMATOR', 'ESTIMATOR', 'PROCUREMENT_COORDINATOR', 'PROCUREMENT_MANAGER', 'SUPPLIER') NOT NULL,
  supplier_id BIGINT UNSIGNED NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at DATETIME NOT NULL,
  accepted_at DATETIME NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_invitation_org_email (organization_id, email, accepted_at),
  CONSTRAINT fk_invitation_organization FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_invitation_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  CONSTRAINT fk_invitation_creator FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS auth_sessions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  membership_id BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at DATETIME NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sessions_expiration (expires_at),
  CONSTRAINT fk_session_membership FOREIGN KEY (membership_id) REFERENCES memberships(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS login_attempts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  email_hash CHAR(64) NOT NULL,
  ip_hash CHAR(64) NOT NULL,
  attempted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_login_attempts (email_hash, ip_hash, attempted_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS signup_attempts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ip_hash CHAR(64) NOT NULL,
  attempted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_signup_attempts (ip_hash, attempted_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS quote_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  bid_id BIGINT UNSIGNED NOT NULL,
  rfq_batch_id BIGINT UNSIGNED NULL,
  supplier_id BIGINT UNSIGNED NOT NULL,
  package_name VARCHAR(180) NOT NULL,
  scope_description TEXT NULL,
  specification_reference VARCHAR(180) NULL,
  quantity DECIMAL(14, 3) NULL,
  unit_of_measure VARCHAR(50) NULL,
  delivery_location VARCHAR(255) NULL,
  supplier_instructions TEXT NULL,
  not_applicable_json JSON NULL,
  owner_name VARCHAR(120) NOT NULL,
  requested_due_date DATE NOT NULL,
  sent_at DATETIME NULL,
  status ENUM('NOT_SENT', 'SENT', 'ACKNOWLEDGED', 'PROMISED', 'PARTIAL', 'RECEIVED', 'DECLINED') NOT NULL DEFAULT 'NOT_SENT',
  critical BOOLEAN NOT NULL DEFAULT FALSE,
  next_action VARCHAR(255) NULL,
  next_action_date DATE NULL,
  supplier_promised_date DATE NULL,
  version INT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_requests_bid FOREIGN KEY (bid_id) REFERENCES bids(id) ON DELETE CASCADE,
  CONSTRAINT fk_requests_rfq_batch FOREIGN KEY (rfq_batch_id) REFERENCES rfq_batches(id) ON DELETE SET NULL,
  CONSTRAINT fk_requests_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  INDEX idx_requests_rfq_batch (rfq_batch_id),
  INDEX idx_requests_bid_status (bid_id, status),
  INDEX idx_requests_owner_action (owner_name, next_action_date),
  INDEX idx_requests_due (requested_due_date, status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS activities (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  quote_request_id BIGINT UNSIGNED NOT NULL,
  type ENUM('CALL', 'EMAIL', 'NOTE', 'MEETING', 'STATUS', 'QUOTE', 'PLUG', 'ESCALATION', 'OWNER_CHANGE', 'ATTACHMENT') NOT NULL,
  outcome VARCHAR(80) NULL,
  notes TEXT NULL,
  actor_name VARCHAR(120) NOT NULL,
  promised_date DATE NULL,
  next_action VARCHAR(255) NULL,
  next_action_date DATE NULL,
  manager_review_flagged BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_activities_request FOREIGN KEY (quote_request_id) REFERENCES quote_requests(id) ON DELETE CASCADE,
  INDEX idx_activities_request_time (quote_request_id, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS quotes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  quote_request_id BIGINT UNSIGNED NOT NULL,
  amount DECIMAL(14, 2) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  taxes DECIMAL(14, 2) NOT NULL DEFAULT 0,
  freight DECIMAL(14, 2) NOT NULL DEFAULT 0,
  installation DECIMAL(14, 2) NOT NULL DEFAULT 0,
  exclusions TEXT NULL,
  delivery_terms VARCHAR(255) NULL,
  source VARCHAR(180) NOT NULL DEFAULT 'Email / phone',
  received_at DATETIME NOT NULL,
  attachment_id BIGINT UNSIGNED NULL,
  approval_status ENUM('PENDING', 'APPROVED', 'REJECTED', 'SUPERSEDED') NOT NULL DEFAULT 'PENDING',
  approval_note TEXT NULL,
  reviewed_by_user_id BIGINT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  version INT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_quotes_request FOREIGN KEY (quote_request_id) REFERENCES quote_requests(id) ON DELETE CASCADE,
  CONSTRAINT fk_quotes_reviewer FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id),
  INDEX idx_quotes_request_received (quote_request_id, received_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS plug_estimates (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  quote_request_id BIGINT UNSIGNED NOT NULL,
  amount DECIMAL(14, 2) NOT NULL,
  estimate_line VARCHAR(180) NOT NULL,
  assumption TEXT NOT NULL,
  source VARCHAR(255) NOT NULL,
  risk_level ENUM('LOW', 'MEDIUM', 'HIGH', 'CRITICAL') NOT NULL DEFAULT 'MEDIUM',
  status ENUM('ACTIVE', 'REPLACED') NOT NULL DEFAULT 'ACTIVE',
  replacement_quote_id BIGINT UNSIGNED NULL,
  variance DECIMAL(14, 2) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  replaced_at DATETIME NULL,
  CONSTRAINT fk_plugs_request FOREIGN KEY (quote_request_id) REFERENCES quote_requests(id) ON DELETE CASCADE,
  CONSTRAINT fk_plugs_replacement_quote FOREIGN KEY (replacement_quote_id) REFERENCES quotes(id),
  INDEX idx_plugs_request_status (quote_request_id, status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS attachments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  quote_request_id BIGINT UNSIGNED NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  storage_name VARCHAR(80) NOT NULL UNIQUE,
  mime_type VARCHAR(120) NOT NULL,
  size_bytes BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_attachments_request FOREIGN KEY (quote_request_id) REFERENCES quote_requests(id) ON DELETE CASCADE
) ENGINE=InnoDB;
