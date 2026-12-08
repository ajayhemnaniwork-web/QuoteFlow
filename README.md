# QuoteFlow

QuoteFlow is a lightweight construction bid-control platform that makes supplier quote ownership, follow-up activity, deadlines, and estimate assumptions visible and accountable. It is a supplier-quote accountability workspace for construction estimating teams. Its public website introduces the product and launch offer; signup creates an independent contractor workspace or supplier marketplace profile. The authenticated product includes role-based access, supplier discovery, multi-item RFQs, quotation review, and approved-project reports. Promises remain outstanding; only recorded quotations count as received; placeholder prices are always labelled as plugs.

## Local MVP

- Editable active bids with unique references and actual submission deadlines; projects can be archived, reopened, or copied with package/supplier assignments reset to not sent.
- Multi-item RFQs distributed to multiple suppliers in one action, with a separate quote response per supplier/item.
- Two-calendar-day default supplier deadline, with a saved per-request override.
- Outstanding, owner, status, critical and supplier/package filters with sortable quote logs; bid summary and CSV export.
- Call/email/note/escalation history, promises, next-action dates and owner-specific follow-up list.
- Quote recording for amount, currency, taxes, freight, installation, exclusions, delivery terms and received date.
- Explicit plug register with named estimate line, written assumption, source and risk level. A real quote replaces an active plug and retains its variance/history.
- Quote comparison, local document attachments outside the static web root, CSV import preview/duplicate detection, and a responsive installable PWA.
- MySQL persistence, parameterized SQL, validation, and optimistic record versions for conflicting edits.
- Tenant-scoped bid change history for project creation, edits, duplication, archiving, and reopening.
- Company-scoped records, password login, 12-hour HTTP-only sessions, and API-enforced roles.
- Public owner signup with transactional organization creation and per-IP signup throttling.
- Public signup for Owner / Manager, Lead Estimator, and Supplier accounts.
- Supplier profiles with company/contact/location data, service areas, tax rates, catalog items, optional pricing, and product images.
- Supplier discovery by catalog-item relevance and project service-area coverage, with automatic matching or manual supplier selection.
- One-time invitations for internal users and suppliers; supplier access is restricted to that supplier profile's sent quote requests across customer workspaces.
- Supplier portal for RFQ acknowledgement, decline, quote submission/revision, quote-document upload, and quote history.
- Project plan room for controlled project-file uploads, categories/revisions, supplier visibility, access-controlled viewing/downloads, and view/download audit events.
- RFQ email delivery to each selected supplier, including the complete item list and an invitation/login link.
- RFQ details for scope, specification references, quantity/unit, delivery location and supplier instructions.
- Quote approval or rejection by an Owner / Manager, Lead Estimator, or Estimator; new supplier revisions supersede previous approvals.
- Clean report view and downloadable PDF/CSV reports, available only after every project item has at least one approved quotation.
- Local demo accounts for all six blueprint personas.

QuoteFlow is free during launch; there is no payment collection or billing integration. This codebase is not yet a production-ready commercial service. Signup does not verify email addresses; invitation and RFQ email require SMTP configuration. If RFQ delivery is unavailable, the records remain **Not sent**, and the workspace reports the delivery status and supplier access link. Password reset, MFA, invite revocation, automated activity notifications, billing, production file scanning/storage, backups and monitoring are not implemented. Escalations are recorded for manager review but do not notify a manager. Do not expose the current local development server to the internet or enter confidential/live bid information.

## Roles

| Role | Main capabilities |
| --- | --- |
| Supplier | Maintain its marketplace profile/catalog; see only sent RFQs assigned to its supplier profile; view project documents shared with invited suppliers; acknowledge or decline; submit/revise pricing, charges, exclusions and documents. Internal notes, plugs and competing suppliers' quotes are not exposed. |
| Estimator | Review bid quote logs and comparisons; record and approve/reject quotations; add documented plugs. |
| Lead estimator | Create bids, coordinate package coverage and owners/deadlines, follow up, manage plugs, compare and approve/reject quotes, and import quote logs. |
| Procurement coordinator | Manage supplier requests, daily follow-ups, promises, quote entry and quote-log imports. |
| Procurement manager | Monitor bid gaps and follow-up tasks, reassign owners and record escalations. |
| Owner / manager | Review the company workspace and bid risk; invite teammates and suppliers; approve/reject quotes; access all internal workflows. |

Authorization is checked by the API, not only hidden in the interface. Internal reads and writes are scoped to the signed-in company's organization. Supplier identities can be linked to tenant-local supplier records, but they see only RFQs and quotes assigned to their own supplier profile; this cross-company access does not reveal other customers' information.

## Requirements

- Node.js 26 LTS (or a Vite-compatible supported Node LTS), npm, and local MySQL.
- MySQL account with permission to create the `quoteflow` database. Existing database records are preserved; the schema uses `CREATE TABLE IF NOT EXISTS`.

## Setup

1. Copy `api/.env.example` to `api/.env`. Set the local database password in `DB_PASSWORD`; keep `.env` private. To send invitations by email, configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, and `EMAIL_FROM`.
2. From the project root, install the packages:

   ```sh
   npm install
   ```

3. Add a demonstration bid, quote log and local role accounts:

   ```sh
   npm run db:seed
   ```

   The command seeds 40 supplier requests only when the database has no bids; it never deletes existing bid data. It also creates local demo users if they do not already exist. Sample data and demo accounts are blocked when `NODE_ENV=production`.

   Default local demo password (local testing only): `QuoteFlowDemo2026!`

   | Persona | Login |
   | --- | --- |
   | Owner / manager | `owner@quoteflow.local` |
   | Lead estimator | `lead@quoteflow.local` |
   | Estimator | `estimator@quoteflow.local` |
   | Procurement coordinator | `procurement@quoteflow.local` |
   | Procurement manager | `manager@quoteflow.local` |
   | Supplier | `supplier@quoteflow.local` |

   Set `DEMO_PASSWORD` before seeding to choose another password for newly created demo users. Never use these local accounts or the documented password in a hosted environment.

4. For isolated UAT, set a private test password and seed a separate, empty `quoteflow_uat` database:

   ```sh
   DB_NAME=quoteflow_uat UAT_PASSWORD='choose-a-local-test-password' npm run db:seed:uat
   ```

   The command refuses production mode, any database name other than `quoteflow_uat`, and any UAT database that already contains organizations, users, bids, or suppliers. It creates synthetic internal and supplier accounts, a 40-request bid log (26 quotations and 14 open requests), and four approved baseline package quotes. All generated users use the supplied `UAT_PASSWORD`; their login addresses are printed by the command. Do not use this dataset or password for production.

5. Start the API and web app:

   ```sh
   npm run dev
   ```

6. Open [http://localhost:5173](http://localhost:5173). The API health check is [http://localhost:4000/api/health](http://localhost:4000/api/health).

The Vite development server proxies `/api` to the local API. The `QUOTE_DUE_BUFFER_DAYS` setting defaults to `2` and accepts `1`–`30`. For LAN phone testing use `HOST=0.0.0.0` and set `VITE_API_URL` to `http://YOUR-LAN-IP:4000/api`. Override `VITE_API_URL`, `HOST`, `PORT`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_NAME`, `CORS_ORIGIN`, and `APP_BASE_URL` as required in local environment files. `TRUST_PROXY_HOPS` defaults to `0`; set it to the exact number of trusted reverse proxies in a hosted deployment so IP-based signup/login controls use the client address. Use HTTPS for a reliable PWA installation; on iPhone, open the HTTPS app in Safari and choose **Share → Add to Home Screen**.

### Supplier and teammate login

For the seeded local supplier demo, sign in with `supplier@quoteflow.local` and the local demo password above. This account only sees requests for its linked sample supplier.

To invite a teammate or supplier, sign in as `owner@quoteflow.local`, open **Team access**, select a role and (for suppliers) a supplier account, then create the invitation. When SMTP is configured, QuoteFlow emails the recipient a one-time link. If email is unconfigured or delivery fails, the page displays the status and lets the owner manually copy the link. The recipient creates a password (12–256 characters) and is signed into the role-specific workspace. Links expire after 72 hours and can be accepted once.

For a new customer, open the public home page and choose **Create an account — Explore for free**. Choose Owner / Manager or Lead Estimator to create a contractor workspace, or Supplier to create a separate supplier profile. Supplier profiles can be edited in the supplier portal; catalog images accept PNG/JPEG up to 5 MB. Signup creates a distinct organization and membership in one database transaction; it does not claim or expose existing organizations' records. The legacy one-time `/auth/setup` endpoint remains for controlled database bootstrap and is not the public signup flow.

## Creating and sending an RFQ

Set the project service location when creating the bid (or update it from the bid workspace). Open the project and choose **Create RFQ**. Manually select supplier records or preview suppliers matched by catalog relevance and service-area coverage. Automatic matching sends the full RFQ to every matching, discoverable supplier. Add the requested response date, owner, and line items with quantities, specification references, scope, delivery locations, and instructions. For each missing checklist detail, enter a reason it does not apply; those notes are shown to suppliers. QuoteFlow creates a response for every item/supplier combination and emails each supplier one RFQ containing the full item list.

An RFQ is marked **Sent** only after its supplier email succeeds. If SMTP is missing or delivery fails, the response rows remain **Not sent**; the workspace displays the delivery result and supplier access link. Configure SMTP before relying on automatic distribution.

## Quote approvals and reporting

Supplier and internal quotation submissions start as **Pending**. Owners / Managers, Lead Estimators, and Estimators can approve or reject pending quotations in **Quote comparison**. A supplier revision marks the previous quotation as superseded and starts the new version as pending. The **Approved report** view and PDF/CSV downloads become available when at least one approved quotation exists for every distinct RFQ package in the project; the report contains all approved quotes for those packages.

## Project plan room

Open **Plan room** to upload PDF, Excel, CSV, PNG or JPEG files (up to 10 MB), label each with a category and revision, and choose whether it is internal-only or shared with invited suppliers. A supplier can access shared documents only when its account has a sent RFQ for that project. View and download requests are logged with the user and timestamp; only Owner / Manager and Lead Estimator roles can upload or remove project documents. File storage is local for this MVP and is not malware-scanned.

## Test and build

```sh
npm test
npm run build
```

The API tests cover public signup, distinct customer workspaces, tenant separation, invitations, supplier marketplace profiles/catalog images, cross-tenant assigned RFQs, automatic supplier matching, project document sharing/auditing and tenant isolation, quote revisions and approvals, report gating, PDF/CSV output, multi-item RFQs, and existing quote-log behavior. To run the MySQL-backed acceptance workflow, set up `api/.env` and run `QUOTE_FLOW_DB_TESTS=1 npm run test --workspace api`. The UI tests cover signup roles, supplier profile management, plan-room uploads, manual and automatic RFQ selection, role-specific workspaces, and visible network errors.

Before any customer production use, deploy behind HTTPS with same-origin API routing; add email verification and configure an email provider for verification, invitations, RFQs and notifications; configure private object storage and malware scanning; add password recovery/MFA and invite revocation; set up operational backups/monitoring, trusted-proxy configuration, and independent security testing; and publish appropriate privacy and service terms. The current local demonstration login and manually shared invitation URLs are not a substitute for production onboarding controls. No cloud environment, email credentials, or production secrets are configured by this repository.

## Spreadsheet import

Export the workbook as UTF-8 CSV with these column names:

```csv
package_name,supplier_name,owner_name,requested_due_date,critical
HVAC equipment,Northstar Mechanical,Alex Morgan,2026-12-10,true
```

The import screen previews rows and identifies invalid/duplicate combinations before saving any valid rows. XLSX parsing is not included in this local MVP; save the worksheet as CSV first.
