import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from './App.jsx';

const bid = {
  id: 1,
  bid_number: 'QF-DEMO-001',
  project_name: 'Riverside Medical Center Renovation',
  project_location: 'Seattle, Washington',
  bid_deadline: '2026-12-19',
  owner_name: 'Alex Morgan',
  version: 0,
  request_count: 2,
  received_count: 0,
  outstanding_count: 2,
  critical_count: 1,
  overdue_count: 0
};

const requests = [
  {
    id: 1,
    company_name: 'Northstar Mechanical',
    package_name: 'HVAC equipment',
    owner_name: 'Alex Morgan',
    requested_due_date: '2026-12-17',
    status: 'PROMISED',
    critical: 1,
    version: 0,
    supplier_promised_date: '2026-12-16',
    next_action: 'Call supplier tomorrow',
    next_action_date: '2026-12-15'
  },
  {
    id: 2,
    company_name: 'Summit Supply',
    package_name: 'Roofing systems',
    owner_name: 'Jordan Lee',
    requested_due_date: '2026-12-17',
    status: 'SENT',
    critical: 0,
    version: 0
  }
];
const bidDetails = {
  id: bid.id,
  bid_number: bid.bid_number,
  project_name: bid.project_name,
  bid_deadline: bid.bid_deadline,
  owner_name: bid.owner_name,
  version: bid.version,
  status: bid.status
};

const estimatorSession = {
  user_id: 1,
  email: 'lead@example.test',
  display_name: 'Alex Morgan',
  organization_id: 1,
  organization_name: 'QuoteFlow Test',
  role: 'LEAD_ESTIMATOR'
};

function mockApi(user = estimatorSession, supplierRequests = [{ id: 8, project_name: 'Riverside Clinic', company_name: 'Northstar Mechanical', package_name: 'HVAC equipment', bid_deadline: '2026-12-19', requested_due_date: '2026-12-17', status: 'SENT', version: 0 }], supplierProfile = null, matchingProfiles = [], archivedProjects = []) {
  global.fetch = vi.fn(async (url) => {
    const body = url.endsWith('/api/auth/status')
      ? { needs_setup: false }
      : url.endsWith('/api/auth/me')
        ? { user }
        : url.endsWith('/api/suppliers')
          ? { suppliers: [{ id: 11, company_name: 'Northstar Mechanical', email: 'quotes@northstar.example' }, { id: 12, company_name: 'Summit Supply', email: 'quotes@summit.example' }], profiles: [] }
            : url.endsWith('/api/supplier/profile')
              ? supplierProfile
              : url.endsWith('/api/suppliers/match')
                ? { project_location: bid.project_location, suppliers: matchingProfiles }
            : url.endsWith('/api/rfqs')
            ? { rfq: { id: 30, item_count: 2, supplier_count: 2 }, deliveries: [{ supplier_id: 11, supplier_name: 'Northstar Mechanical', status: 'sent', portal_url: '/login' }, { supplier_id: 12, supplier_name: 'Summit Supply', status: 'not_configured', portal_url: '/?invite=test-token' }] }
        : url.endsWith('/api/supplier/requests')
          ? { requests: supplierRequests, quotes: [], attachments: [] }
          : url.endsWith('/api/supplier/documents')
            ? { documents: [] }
          : url.endsWith('/api/bids/1/documents')
            ? { documents: [], events: [] }
          : url.startsWith('/api/bids?status=ARCHIVED')
            ? { bids: archivedProjects }
          : url.endsWith('/api/bids')
      ? { bids: [bid] }
      : url.endsWith('/api/bids/1/requests')
        ? { bid: bidDetails, requests, quotes: [], plugs: [], activities: [], attachments: [] }
        : url.endsWith('/api/config')
          ? { quote_due_buffer_days: 2 }
          : { tasks: [] };
    return { ok: true, status: 200, json: async () => body };
  });
}

describe('QuoteFlow bid workspace', () => {
  beforeEach(() => mockApi());
  afterEach(() => { cleanup(); vi.restoreAllMocks(); window.history.replaceState({}, '', '/'); });

  it('shows the public product site with launch pricing and account creation', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: 'Sign in to continue.' }) }));
    render(<App />);
    expect(await screen.findByRole('heading', { name: /know where every quote stands/i })).toBeInTheDocument();
    expect(screen.getByText('FREE FOR NOW')).toBeInTheDocument();
    expect(screen.getByText('Find the right suppliers')).toBeInTheDocument();
    expect(screen.getByText('Approve before you report')).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).getByRole('link', { name: /create an account.*explore for free/i })).toHaveAttribute('href', '/signup');
    expect(screen.getByText(/Each contractor signup creates a separate company workspace/)).toBeInTheDocument();
  });

  it('creates a separate company workspace from the public signup form', async () => {
    window.history.replaceState({}, '', '/signup');
    const owner = { ...estimatorSession, display_name: 'Customer Owner', role: 'OWNER_MANAGER' };
    global.fetch = vi.fn(async (url) => {
      if (url.endsWith('/api/auth/me')) return { ok: false, status: 401, json: async () => ({ error: 'Sign in to continue.' }) };
      if (url.endsWith('/api/auth/signup')) return { ok: true, status: 201, json: async () => ({ user: owner }) };
      if (url.endsWith('/api/bids')) return { ok: true, status: 200, json: async () => ({ bids: [] }) };
      if (url.startsWith('/api/bids?status=ARCHIVED')) return { ok: true, status: 200, json: async () => ({ bids: [] }) };
      if (url.endsWith('/api/config')) return { ok: true, status: 200, json: async () => ({ quote_due_buffer_days: 2 }) };
      if (url.endsWith('/api/tasks')) return { ok: true, status: 200, json: async () => ({ tasks: [] }) };
      return { ok: true, status: 200, json: async () => ({}) };
    });
    render(<App />);
    fireEvent.change(await screen.findByLabelText('Company name'), { target: { value: 'Customer Company' } });
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Customer Owner' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'owner@customer.example' } });
    fireEvent.change(screen.getByLabelText('Password (12+ characters)'), { target: { value: 'CustomerPassword2026!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create free account' }));
    expect(await screen.findByText('Customer Owner')).toBeInTheDocument();
    const signupRequest = global.fetch.mock.calls.find(([url]) => url.endsWith('/api/auth/signup'));
    expect(JSON.parse(signupRequest[1].body)).toMatchObject({
      company_name: 'Customer Company',
      display_name: 'Customer Owner',
      email: 'owner@customer.example'
    });
  });

  it('shows supplier profile fields when signing up as a supplier', async () => {
    window.history.replaceState({}, '', '/signup');
    global.fetch = vi.fn(async (url) => {
      if (url.endsWith('/api/auth/me')) return { ok: false, status: 401, json: async () => ({ error: 'Sign in to continue.' }) };
      return { ok: true, status: 200, json: async () => ({}) };
    });
    render(<App />);
    fireEvent.change(await screen.findByLabelText('Create account as'), { target: { value: 'SUPPLIER' } });
    expect(screen.getByLabelText('Phone')).toBeInTheDocument();
    expect(screen.getByLabelText('City')).toBeInTheDocument();
    expect(screen.getByLabelText(/Applicable tax rate/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Service areas/)).toBeInTheDocument();
  });

  it('asks a signed-in user for a password when accepting another person’s invitation', async () => {
    window.history.replaceState({}, '', '/?invite=ThisIsAnOpaqueInvitationToken0123456789');
    const invitedUser = {
      ...estimatorSession,
      user_id: 8,
      email: 'supplier@example.test',
      display_name: 'Supplier Invitee',
      role: 'SUPPLIER',
      supplier_id: 9
    };
    global.fetch = vi.fn(async (url) => {
      if (url.endsWith('/api/auth/me')) return { ok: true, status: 200, json: async () => ({ user: estimatorSession }) };
      if (url.includes('/api/auth/invitations/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            invitation: {
              email: invitedUser.email,
              display_name: invitedUser.display_name,
              role: 'SUPPLIER',
              organization_name: 'Customer Company'
            }
          })
        };
      }
      if (url.endsWith('/api/auth/accept-invitation')) return { ok: true, status: 201, json: async () => ({ user: invitedUser }) };
      if (url.endsWith('/api/supplier/requests')) {
        return { ok: true, status: 200, json: async () => ({ requests: [], quotes: [], attachments: [] }) };
      }
      if (url.endsWith('/api/supplier/documents')) {
        return { ok: true, status: 200, json: async () => ({ documents: [] }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    });
    render(<App />);
    expect(await screen.findByText('Customer Company')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Create password (12+ characters)'), {
      target: { value: 'SupplierPassword2026!' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create account and accept' }));
    expect(await screen.findByText('Your quote requests')).toBeInTheDocument();
    const acceptRequest = global.fetch.mock.calls.find(([url]) => url.endsWith('/api/auth/accept-invitation'));
    expect(JSON.parse(acceptRequest[1].body).password).toBe('SupplierPassword2026!');
  });

  it('shows the supplier, owner, requested date and action for outstanding promises without counting them as quotes', async () => {
    render(<App />);
    expect(await screen.findByText('Northstar Mechanical')).toBeInTheDocument();
    expect(screen.getAllByText('Alex Morgan').length).toBeGreaterThan(0);
    expect(screen.getByText('Call supplier tomorrow')).toBeInTheDocument();
    expect(screen.getByText('Promised · not received')).toBeInTheDocument();
    expect(screen.getByText('Still outstanding')).toBeInTheDocument();
    expect(screen.getByText('Critical gaps')).toBeInTheDocument();
    expect(screen.getAllByText('2', { selector: '.metric-value' })).toHaveLength(2);
  });

  it('sorts the filtered quote log by supplier', async () => {
    mockApi(estimatorSession, [requests[1], requests[0]]);
    render(<App />);
    const sortControl = await screen.findByLabelText('Sort supplier responses');
    await waitFor(() => expect(sortControl).toBeEnabled());
    fireEvent.change(sortControl, { target: { value: 'SUPPLIER' } });
    const rows = screen.getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Northstar Mechanical');
    expect(rows[2]).toHaveTextContent('Summit Supply');
  });

  it('edits project details using the current bid version', async () => {
    render(<App />);
    const editButton = await screen.findByRole('button', { name: 'Edit project' });
    await waitFor(() => expect(editButton).toBeEnabled());
    fireEvent.click(editButton);
    fireEvent.change(screen.getByLabelText(/Project name/), { target: { value: 'Riverside Clinic Expansion' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save project' }));
    await waitFor(() => {
      expect(global.fetch.mock.calls.some(([url, options]) => url.endsWith('/api/bids/1') && options?.method === 'PATCH')).toBe(true);
    });
    const update = global.fetch.mock.calls.find(([url, options]) => url.endsWith('/api/bids/1') && options?.method === 'PATCH');
    expect(JSON.parse(update[1].body)).toMatchObject({
      project_name: 'Riverside Clinic Expansion',
      project_location: bid.project_location,
      bid_deadline: bid.bid_deadline,
      owner_name: bid.owner_name,
      version: 0
    });
  });

  it('offers project duplication, archive, and reopening actions', async () => {
    const archived = { id: 2, project_name: 'Archived project', version: 4 };
    mockApi(estimatorSession, undefined, null, [], [archived]);
    render(<App />);
    const duplicateButton = await screen.findByRole('button', { name: 'Duplicate project' });
    await waitFor(() => expect(duplicateButton).toBeEnabled());
    fireEvent.click(duplicateButton);
    expect(await screen.findByRole('heading', { name: 'Duplicate project' })).toBeInTheDocument();
    expect(screen.getByText((content, element) => element?.tagName === 'P' && content.includes('follow-up history will not'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create project copy' }));
    await waitFor(() => {
      expect(global.fetch.mock.calls.some(([url, options]) => url.endsWith('/api/bids/1/duplicate') && options?.method === 'POST')).toBe(true);
    });
    const duplicate = global.fetch.mock.calls.find(([url, options]) => url.endsWith('/api/bids/1/duplicate') && options?.method === 'POST');
    expect(JSON.parse(duplicate[1].body)).toMatchObject({
      project_name: `${bid.project_name} - Copy`,
      owner_name: estimatorSession.display_name
    });

    fireEvent.click(screen.getByRole('button', { name: 'Archive project' }));
    await waitFor(() => {
      expect(global.fetch.mock.calls.some(([url, options]) => url.endsWith('/api/bids/1/archive') && options?.method === 'POST')).toBe(true);
    });
    fireEvent.change(screen.getByLabelText('Archived projects'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reopen project' }));
    await waitFor(() => {
      expect(global.fetch.mock.calls.some(([url, options]) => url.endsWith('/api/bids/2/reopen') && options?.method === 'POST')).toBe(true);
    });
    const reopen = global.fetch.mock.calls.find(([url, options]) => url.endsWith('/api/bids/2/reopen') && options?.method === 'POST');
    expect(JSON.parse(reopen[1].body)).toEqual({ version: 4 });
  });

  it('uploads controlled project documents from the plan room', async () => {
    render(<App />);
    await screen.findByRole('option', { name: /Riverside Medical Center Renovation/ });
    fireEvent.click(screen.getByRole('button', { name: 'Plan room' }));
    expect(await screen.findByRole('heading', { name: 'Plan room' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upload document' })).toBeEnabled());
    const file = new window.File(['drawing'], 'drawing.pdf', { type: 'application/pdf' });
    const fileInput = screen.getByLabelText('File *');
    fireEvent.change(fileInput, { target: { files: [file] } });
    expect(fileInput.files[0].name).toBe('drawing.pdf');
    fireEvent.click(screen.getByRole('checkbox', { name: /share with suppliers invited to this project/i }));
    fireEvent.submit(fileInput.closest('form'));
    await waitFor(() => {
      expect(global.fetch.mock.calls.some(([url]) => url.endsWith('/api/bids/1/documents'))).toBe(true);
    });
    const uploadCall = global.fetch.mock.calls.find(([url, options]) =>
      url.endsWith('/api/bids/1/documents') && options?.method === 'POST');
    expect(uploadCall).toBeDefined();
    expect(uploadCall[1].body).toBeInstanceOf(FormData);
    expect(uploadCall[1].body.get('supplier_access')).toBe('true');
  });

  it('creates one multi-item RFQ for several suppliers and reports email delivery status', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Create RFQ' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: /Northstar Mechanical/ }));
    fireEvent.click(await screen.findByRole('checkbox', { name: /Summit Supply/ }));
    fireEvent.change(screen.getByLabelText(/Item \/ package name/), { target: { value: 'HVAC equipment' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    fireEvent.change(screen.getAllByLabelText(/Item \/ package name/)[1], { target: { value: 'Controls package' } });
    for (const reasonInput of screen.getAllByLabelText(/N\/A reason/)) {
      fireEvent.change(reasonInput, { target: { value: 'Not applicable to this package.' } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Send RFQ' }));

    expect(await screen.findByText('RFQ created for 2 items and 2 suppliers.')).toBeInTheDocument();
    expect(screen.getByText(/Summit Supply: email not configured; request is not sent/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Supplier access link' })).toHaveAttribute('href', '/?invite=test-token');
    const rfqCall = global.fetch.mock.calls.find(([url]) => url.endsWith('/api/rfqs'));
    expect(JSON.parse(rfqCall[1].body)).toMatchObject({
      bid_id: 1,
      selection_mode: 'MANUAL',
      supplier_refs: ['local:11', 'local:12'],
      items: [
        { package_name: 'HVAC equipment' },
        { package_name: 'Controls package' }
      ]
    });
  });

  it('previews automatic supplier matches before sending a matched RFQ', async () => {
    mockApi(estimatorSession, undefined, null, [{ profile_id: 70, company_name: 'Seattle HVAC Co', matched_item_count: 1 }]);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Create RFQ' }));
    fireEvent.change(screen.getByLabelText('Supplier selection'), { target: { value: 'MATCHING' } });
    fireEvent.change(screen.getByLabelText(/Item \/ package name/), { target: { value: 'HVAC equipment' } });
    for (const reasonInput of screen.getAllByLabelText(/N\/A reason/)) {
      fireEvent.change(reasonInput, { target: { value: 'Not applicable to this package.' } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Preview matches' }));
    expect(await screen.findByText('Seattle HVAC Co')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send RFQ' }));
    expect(await screen.findByText('RFQ created for 2 items and 2 suppliers.')).toBeInTheDocument();
    const rfqCall = global.fetch.mock.calls.find(([url]) => url.endsWith('/api/rfqs'));
    expect(JSON.parse(rfqCall[1].body)).toMatchObject({
      selection_mode: 'MATCHING',
      bid_id: 1,
      items: [{ package_name: 'HVAC equipment' }]
    });
    expect(JSON.parse(rfqCall[1].body)).not.toHaveProperty('supplier_refs');
  });

  it('lets a marketplace supplier edit its profile and service area', async () => {
    const supplier = { ...estimatorSession, role: 'SUPPLIER', supplier_profile_id: 50, display_name: 'Vendor Contact' };
    const profileData = {
      profile: {
        company_name: 'Seattle HVAC Co',
        contact_name: 'Vendor Contact',
        email: 'vendor@example.test',
        phone: '',
        location_city: 'Seattle',
        location_region: 'Washington',
        postal_code: '',
        country_code: 'US',
        applicable_tax_rate: 8.5,
        service_areas: ['Seattle, Washington']
      },
      catalog: [{ id: 2, item_name: 'HVAC equipment', description: 'Commercial HVAC systems', price: null, currency: 'USD' }]
    };
    mockApi(supplier, [], profileData);
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Supplier profile & product catalog' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Service areas/), { target: { value: 'Seattle, Washington\nTacoma, Washington' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save supplier profile' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Supplier profile updated.');
    const saveCall = global.fetch.mock.calls.find(([url, options]) =>
      url.endsWith('/api/supplier/profile') && options?.method === 'PUT');
    expect(JSON.parse(saveCall[1].body).service_areas).toEqual(['Seattle, Washington', 'Tacoma, Washington']);
  });

  it('shows an explicit connection error instead of a false-success state', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('offline'));
    render(<App />);
    expect(await screen.findByText('Workspace unavailable')).toBeInTheDocument();
    expect(screen.getByText(/Can’t reach QuoteFlow/)).toBeInTheDocument();
  });

  it('shows only the supplier portal for a supplier session', async () => {
    mockApi({ ...estimatorSession, role: 'SUPPLIER' });
    render(<App />);
    expect(await screen.findByText('Your quote requests')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Shared project documents' })).toBeInTheDocument();
    expect(await screen.findByText(/Northstar Mechanical/)).toBeInTheDocument();
    expect(screen.queryByText('Bid workspace')).not.toBeInTheDocument();
    expect(screen.queryByText('Call supplier tomorrow')).not.toBeInTheDocument();
  });

  it('groups a multi-item RFQ in the supplier portal with one RFQ-level acknowledgement', async () => {
    mockApi({ ...estimatorSession, role: 'SUPPLIER' }, [
      { id: 21, rfq_batch_id: 7, project_name: 'Riverside Clinic', company_name: 'Northstar Mechanical', package_name: 'HVAC equipment', bid_deadline: '2026-12-19', requested_due_date: '2026-12-17', status: 'SENT', version: 0 },
      { id: 22, rfq_batch_id: 7, project_name: 'Riverside Clinic', company_name: 'Northstar Mechanical', package_name: 'Controls package', bid_deadline: '2026-12-19', requested_due_date: '2026-12-17', status: 'SENT', version: 0 }
    ]);
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Request for quote · 2 items' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'HVAC equipment' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Controls package' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Acknowledge RFQ' }));
    expect(global.fetch.mock.calls.some(([url]) => url.endsWith('/api/supplier/rfqs/7/acknowledge'))).toBe(true);
  });

  it('shows sign-in instead of exposing bid data when no session exists', async () => {
    window.history.replaceState({}, '', '/login');
    global.fetch = vi.fn(async (url) => {
      if (url.endsWith('/api/auth/status')) return { ok: true, status: 200, json: async () => ({ needs_setup: false }) };
      return { ok: false, status: 401, json: async () => ({ error: 'Sign in to continue.' }) };
    });
    render(<App />);
    expect(await screen.findByText('Welcome back')).toBeInTheDocument();
    expect(screen.queryByText('Northstar Mechanical')).not.toBeInTheDocument();
    expect(screen.queryByText('Local demo accounts')).not.toBeInTheDocument();
    expect(screen.queryByText('supplier@quoteflow.local')).not.toBeInTheDocument();
    expect(screen.queryByText('QuoteFlowDemo2026!')).not.toBeInTheDocument();
  });
});
