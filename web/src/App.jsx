import { useCallback, useEffect, useMemo, useState } from 'react';
import './history.css';
import './auth.css';
import './plan-room.css';
import MarketingSite from './MarketingSite.jsx';

const API_URL = import.meta.env.VITE_API_URL || '/api';
const STATUS_LABELS = {
  NOT_SENT: 'Not sent',
  SENT: 'Sent',
  ACKNOWLEDGED: 'Acknowledged',
  PROMISED: 'Promised',
  PARTIAL: 'Partial',
  RECEIVED: 'Received',
  DECLINED: 'Declined'
};

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...options,
      credentials: 'include',
      headers: options.body instanceof FormData
        ? options.headers
        : { 'Content-Type': 'application/json', ...options.headers },
      body: options.body && !(options.body instanceof FormData) ? JSON.stringify(options.body) : options.body
    });
  } catch {
    throw new Error('Can’t reach QuoteFlow. Check that the API is running, then retry.');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || 'The request could not be saved.');
    error.status = response.status;
    throw error;
  }
  return body;
}

function formatCurrency(value, currency = 'USD') {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(value || 0));
}

function prettyDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(`${String(value).slice(0, 10)}T12:00:00`));
}

function dateInputValue(daysFromNow = 0) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  return date.toISOString().slice(0, 10);
}

function Glyph({ name, size = 18 }) {
  const shapes = {
    logo: <><path d="M7 17.5 12 22l11-12"/><path d="M4.5 12a7.5 7.5 0 0 1 12.8-5.3L19 8"/></>,
    grid: <><rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="10" width="8" height="11" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/></>,
    tasks: <><path d="m8 6 13 0"/><path d="m8 12 13 0"/><path d="m8 18 13 0"/><path d="m3 6 .5.5L5 5"/><path d="m3 12 .5.5L5 11"/><path d="m3 18 .5.5L5 17"/></>,
    compare: <><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M16 3h3a2 2 0 0 1 2 2v3"/><path d="M8 21H5a2 2 0 0 1-2-2v-3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/><path d="M8 12h8"/><path d="m13 9 3 3-3 3"/></>,
    plus: <><path d="M12 5v14"/><path d="M5 12h14"/></>,
    search: <><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></>,
    arrow: <><path d="M7 17 17 7"/><path d="M7 7h10v10"/></>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    warning: <><path d="m10.3 3.9-8.1 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.8-3.1l-8.1-14a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></>,
    download: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></>,
    close: <><path d="m18 6-12 12"/><path d="m6 6 12 12"/></>,
    phone: <><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7L9.5 7a2 2 0 0 1-.6 2.1L7.6 10.4a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.6l3.3.4a2 2 0 0 1 1.7 2Z"/></>,
    file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h6"/></>,
    upload: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/></>
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shapes[name] || shapes.file}</svg>;
}

function Modal({ title, onClose, children }) {
  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-heading">
        <div className="modal-heading">
          <div><p className="eyebrow">QUOTEFLOW WORKSPACE</p><h2 id="modal-heading">{title}</h2></div>
          <button className="icon-button" aria-label="Close" onClick={onClose}><Glyph name="close" /></button>
        </div>
        {children}
      </section>
    </div>
  );
}

const ROLE_LABELS = {
  OWNER_MANAGER: 'Owner / manager',
  LEAD_ESTIMATOR: 'Lead estimator',
  ESTIMATOR: 'Estimator',
  PROCUREMENT_COORDINATOR: 'Procurement coordinator',
  PROCUREMENT_MANAGER: 'Procurement manager',
  SUPPLIER: 'Supplier'
};

function App() {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState('');
  const [pathname, setPathname] = useState(window.location.pathname);
  const inviteToken = new URLSearchParams(window.location.search).get('invite');

  useEffect(() => {
    const updatePathname = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', updatePathname);
    return () => window.removeEventListener('popstate', updatePathname);
  }, []);

  const reloadSession = useCallback(async () => {
    setAuthLoading(true);
    setAuthError('');
    try {
      try {
        const current = await api('/auth/me');
        setSession(current.user);
      } catch (error) {
        if (error.status !== 401) throw error;
        setSession(null);
      }
    } catch (error) {
      setAuthError(error.message);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => { reloadSession(); }, [reloadSession]);

  async function signIn(credentials) {
    const result = await api('/auth/login', { method: 'POST', body: credentials });
    if (result.user) setSession(result.user);
    return result;
  }

  async function createOrganization(values) {
    const result = await api('/auth/signup', { method: 'POST', body: values });
    setSession(result.user);
  }

  async function signOut() {
    try {
      await api('/auth/logout', { method: 'POST', body: {} });
    } finally {
      setSession(null);
      window.history.replaceState({}, '', '/');
      setPathname('/');
    }
  }

  if (authLoading) return <AuthLoading />;
  if (inviteToken) {
    return <InvitationPage token={inviteToken} session={session} onSignIn={signIn} onAccepted={(user) => {
      setSession(user);
      window.history.replaceState({}, '', '/');
    }} />;
  }
  if (authError) return <AuthFailure error={authError} onRetry={reloadSession} />;
  if (session?.role === 'SUPPLIER') return <SupplierPortal session={session} onLogout={signOut} />;
  if (session) return <InternalWorkspace session={session} onLogout={signOut} />;
  if (pathname === '/signup') return <AuthPage mode="signup" onSignup={createOrganization} onSignIn={signIn} />;
  if (pathname === '/login') return <AuthPage mode="login" onSignIn={signIn} />;
  return <MarketingSite />;
}

function InternalWorkspace({ session, onLogout }) {
  const [bids, setBids] = useState([]);
  const [archivedBids, setArchivedBids] = useState([]);
  const [archivedBidId, setArchivedBidId] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [workspace, setWorkspace] = useState(null);
  const [documentRoom, setDocumentRoom] = useState({ documents: [], events: [] });
  const [tasks, setTasks] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [supplierProfiles, setSupplierProfiles] = useState([]);
  const [reportData, setReportData] = useState(null);
  const [page, setPage] = useState('bids');
  const [modal, setModal] = useState(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('OUTSTANDING');
  const [sortMode, setSortMode] = useState('DEFAULT');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [bufferDays, setBufferDays] = useState(2);
  const [criticalOnly, setCriticalOnly] = useState(false);
  const [bannerError, setBannerError] = useState('');
  const [bannerNotice, setBannerNotice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const canEditBids = ['OWNER_MANAGER', 'LEAD_ESTIMATOR'].includes(session.role);
  const canAddRequests = ['OWNER_MANAGER', 'LEAD_ESTIMATOR', 'PROCUREMENT_COORDINATOR', 'PROCUREMENT_MANAGER'].includes(session.role);
  const canFollowUp = ['OWNER_MANAGER', 'LEAD_ESTIMATOR', 'PROCUREMENT_COORDINATOR', 'PROCUREMENT_MANAGER'].includes(session.role);
  const canRecordQuotes = ['OWNER_MANAGER', 'LEAD_ESTIMATOR', 'ESTIMATOR', 'PROCUREMENT_COORDINATOR'].includes(session.role);
  const canAddPlugs = ['OWNER_MANAGER', 'LEAD_ESTIMATOR', 'ESTIMATOR'].includes(session.role);
  const canApproveQuotes = ['OWNER_MANAGER', 'LEAD_ESTIMATOR', 'ESTIMATOR'].includes(session.role);
  const isOwner = session.role === 'OWNER_MANAGER';

  const refreshBids = useCallback(async (preferredId) => {
    const [result, archivedResult] = await Promise.all([
      api('/bids'),
      api('/bids?status=ARCHIVED')
    ]);
    setBids(result.bids);
    setArchivedBids(archivedResult.bids);
    setArchivedBidId((current) => archivedResult.bids.some((bid) => String(bid.id) === current) ? current : '');
    const id = preferredId || selectedId || result.bids[0]?.id;
    if (id && result.bids.some((bid) => bid.id === id)) {
      setSelectedId(id);
      const [details, room] = await Promise.all([
        api(`/bids/${id}/requests`),
        api(`/bids/${id}/documents`)
      ]);
      setWorkspace(details);
      setDocumentRoom(room);
    } else {
      setSelectedId(null);
      setWorkspace(null);
      setDocumentRoom({ documents: [], events: [] });
    }
  }, [selectedId]);

  const refreshTasks = useCallback(async () => {
    if (!['OWNER_MANAGER', 'LEAD_ESTIMATOR', 'PROCUREMENT_COORDINATOR', 'PROCUREMENT_MANAGER'].includes(session.role)) {
      setTasks([]);
      return;
    }
    const result = await api('/tasks');
    setTasks(result.tasks);
  }, [session.role]);

  useEffect(() => {
    Promise.all([
      refreshBids(),
      refreshTasks(),
      api('/config'),
      canAddRequests ? api('/suppliers') : Promise.resolve({ suppliers: [] })
    ])
      .then(([, , config, supplierData]) => {
        setBufferDays(config.quote_due_buffer_days);
        setSuppliers(supplierData.suppliers || []);
        setSupplierProfiles(supplierData.profiles || []);
      })
      .catch((error) => setBannerError(error.message))
      .finally(() => setLoading(false));
  }, [refreshBids, refreshTasks, canAddRequests]);

  async function selectBid(id) {
    setSelectedId(id);
    setBannerError('');
    try {
      const [details, room] = await Promise.all([
        api(`/bids/${id}/requests`),
        api(`/bids/${id}/documents`)
      ]);
      setWorkspace(details);
      setDocumentRoom(room);
    } catch (error) {
      setBannerError(error.message);
    }
  }

  const currentBid = workspace?.bid
    ? { ...workspace.bid, ...(bids.find((bid) => bid.id === workspace.bid.id) || {}) }
    : undefined;
  const ownerNames = useMemo(() => [...new Set((workspace?.requests || []).map((request) => request.owner_name))].sort(), [workspace]);
  const taskOwnerNames = useMemo(() => [...new Set(tasks.map((task) => task.owner_name))].sort(), [tasks]);
  const filteredRequests = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = (workspace?.requests || []).filter((request) => {
      const isOutstanding = !['RECEIVED', 'DECLINED'].includes(request.status);
      if (statusFilter === 'OUTSTANDING' && !isOutstanding) return false;
      if (statusFilter !== 'OUTSTANDING' && statusFilter !== 'ALL' && request.status !== statusFilter) return false;
      if (ownerFilter && request.owner_name !== ownerFilter) return false;
      if (criticalOnly && !request.critical) return false;
      if (needle && !`${request.company_name} ${request.package_name} ${request.owner_name} ${request.next_action || ''}`.toLowerCase().includes(needle)) return false;
      return true;
    });
    if (sortMode === 'DEFAULT') return filtered;
    const comparators = {
      DUE: (left, right) => left.requested_due_date.localeCompare(right.requested_due_date),
      SUPPLIER: (left, right) => left.company_name.localeCompare(right.company_name),
      PACKAGE: (left, right) => left.package_name.localeCompare(right.package_name),
      OWNER: (left, right) => left.owner_name.localeCompare(right.owner_name),
      STATUS: (left, right) => left.status.localeCompare(right.status)
    };
    return filtered.sort(comparators[sortMode]);
  }, [workspace, query, statusFilter, ownerFilter, criticalOnly, sortMode]);

  async function perform(action) {
    setBusy(true);
    setBannerError('');
    try {
      const result = await action();
      await Promise.all([refreshBids(result?.bid?.id || selectedId), refreshTasks()]);
      if (canAddRequests) {
        const supplierData = await api('/suppliers');
        setSuppliers(supplierData.suppliers);
        setSupplierProfiles(supplierData.profiles || []);
      }
      setModal(null);
      return result;
    } catch (error) {
      setBannerError(error.message);
      throw error;
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    const rows = filteredRequests.map((request) => [
      request.package_name,
      request.company_name,
      request.owner_name,
      request.requested_due_date,
      request.status,
      request.last_activity || '',
      request.next_action || '',
      request.critical ? 'yes' : 'no'
    ]);
    const csv = [['Package', 'Supplier', 'Owner', 'Requested deadline', 'Status', 'Last activity', 'Next action', 'Critical'], ...rows]
      .map((row) => row.map((field) => `"${String(field).replaceAll('"', '""')}"`).join(',')).join('\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    link.download = `${currentBid?.bid_number || 'quote-log'}-quote-log.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  const metrics = currentBid ? [
    { label: 'Supplier requests', value: currentBid.request_count || 0, note: 'Across this bid', tone: 'neutral' },
    { label: 'Quotes received', value: currentBid.received_count || 0, note: `${currentBid.request_count ? Math.round((currentBid.received_count / currentBid.request_count) * 100) : 0}% response rate`, tone: 'green' },
    { label: 'Still outstanding', value: currentBid.outstanding_count || 0, note: 'Need an owner & next step', tone: 'amber' },
    { label: 'Critical gaps', value: currentBid.critical_count || 0, note: 'Missing critical pricing', tone: 'red' }
  ] : [];
  const viewTitle = page === 'tasks' ? 'Follow-up tasks' : page === 'compare' ? 'Quote comparison' : page === 'report' ? 'Approved quote report' : page === 'import' ? 'Import quote log' : page === 'admin' ? 'Team access' : 'Bid-day control';

  async function openApprovedReport() {
    if (!selectedId) return;
    setBannerError('');
    try {
      setReportData(await api(`/bids/${selectedId}/report`));
      setPage('report');
    } catch (error) {
      setBannerError(error.message);
    }
  }

  async function downloadApprovedReport(format) {
    const response = await fetch(`${API_URL}/bids/${selectedId}/report.${format}`, { credentials: 'include' });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || 'The report could not be downloaded.');
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${reportData.bid.bid_number}-approved-quotes.${format}`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function reviewQuote(quote, status) {
    await perform(() => api(`/quotes/${quote.id}/approval`, {
      method: 'POST',
      body: { status, version: quote.version }
    }));
  }

  async function changeStatus(request, status) {
    await perform(() => api(`/requests/${request.id}/status`, {
      method: 'PATCH',
      body: { status, version: request.version }
    }));
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setPage('bids'); }}>
          <span className="brand-icon"><Glyph name="logo" size={22} /></span>
          <span className="brand-word">Quote<span>Flow</span><small>BID CONTROL</small></span>
        </a>
        <div className="nav-caption">WORKSPACE</div>
        <nav className="side-nav" aria-label="Main navigation">
          <button className={page === 'bids' ? 'nav-item active' : 'nav-item'} onClick={() => setPage('bids')}><Glyph name="grid" />Bid workspace</button>
          <button className={page === 'documents' ? 'nav-item active' : 'nav-item'} onClick={() => setPage('documents')}><Glyph name="file" />Plan room</button>
          {canFollowUp && <button className={page === 'tasks' ? 'nav-item active' : 'nav-item'} onClick={() => setPage('tasks')}><Glyph name="tasks" />Follow-ups<span className="nav-count">{tasks.length}</span></button>}
          <button className={page === 'compare' ? 'nav-item active' : 'nav-item'} onClick={() => setPage('compare')}><Glyph name="compare" />Quote comparison</button>
          {['OWNER_MANAGER', 'LEAD_ESTIMATOR', 'PROCUREMENT_COORDINATOR'].includes(session.role) && <button className={page === 'import' ? 'nav-item active' : 'nav-item'} onClick={() => setPage('import')}><Glyph name="upload" />Import quote log</button>}
          {isOwner && <button className={page === 'admin' ? 'nav-item active' : 'nav-item'} onClick={() => setPage('admin')}><Glyph name="tasks" />Team access</button>}
        </nav>
        <div className="sidebar-bottom">
          <div className="secure-note"><span className="secure-dot" /><span>SECURE WORKSPACE<small>{session.organization_name || 'Company account'}</small></span></div>
          <div className="profile"><div className="avatar">{session.display_name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</div><div><strong>{session.display_name}</strong><small>{ROLE_LABELS[session.role]}</small></div><button className="profile-more" onClick={onLogout} aria-label="Sign out">Sign out</button></div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb">Projects <span>/</span> <strong>{currentBid?.project_name || 'Bid workspace'}</strong></div>
          <div className="topbar-actions"><span className="local-pill"><i /> Signed in</span><div className="avatar avatar-small">{session.display_name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</div></div>
        </header>

        <div className="page-wrap">
          {bannerNotice && <div className="rfq-delivery-notice" role="status">
            <strong>RFQ created for {bannerNotice.rfq.item_count} item{bannerNotice.rfq.item_count === 1 ? '' : 's'} and {bannerNotice.rfq.supplier_count} supplier{bannerNotice.rfq.supplier_count === 1 ? '' : 's'}.</strong>
            {bannerNotice.deliveries.map((delivery) => <p key={delivery.supplier_id}>
              {delivery.supplier_name}: {delivery.status === 'sent' ? 'email sent' : delivery.status === 'disabled' ? 'email disabled; request is not sent' : delivery.status === 'not_configured' ? 'email not configured; request is not sent' : 'email failed; request is not sent'}
              {delivery.status !== 'sent' && <> · <a href={delivery.portal_url}>Supplier access link</a></>}
            </p>)}
            <button className="text-button" onClick={() => setBannerNotice(null)}>Dismiss</button>
          </div>}
          {bannerError && <div className="alert" role="alert"><Glyph name="warning" size={17} />{bannerError}<button onClick={() => setBannerError('')} aria-label="Dismiss error"><Glyph name="close" size={15} /></button></div>}
          {page === 'documents' ? (
            <section>
              <div className="page-heading"><div><p className="eyebrow">PROJECT DOCUMENTS</p><h1>Plan room</h1><p className="page-subtitle">Share controlled drawings, specifications and addenda with suppliers invited to this project.</p></div><select className="select-small" aria-label="Select bid for plan room" value={selectedId || ''} onChange={(event) => selectBid(Number(event.target.value))}>{bids.map((bid) => <option key={bid.id} value={bid.id}>{bid.project_name}</option>)}{!bids.length && <option value="">No projects yet</option>}</select></div>
              <DocumentRoom
                bid={currentBid}
                documents={documentRoom.documents}
                events={documentRoom.events}
                canManage={canEditBids}
                busy={busy}
                onUpload={(form) => perform(() => api(`/bids/${selectedId}/documents`, { method: 'POST', body: form }))}
                onDelete={(document) => perform(() => api(`/bids/${selectedId}/documents/${document.id}`, { method: 'DELETE' }))}
              />
            </section>
          ) : page === 'admin' ? (
            <section>
              <div className="page-heading"><div><p className="eyebrow">PEOPLE & ACCESS</p><h1>Invite teammates and suppliers</h1><p className="page-subtitle">Role-based access is enforced by the API. Supplier accounts are restricted to their own invited quote requests.</p></div></div>
              <TeamAccess />
            </section>
          ) : page === 'tasks' ? (
            <section>
              <div className="page-heading"><div><p className="eyebrow">YOUR NEXT ACTIONS</p><h1>Follow-up tasks</h1><p className="page-subtitle">Keep supplier commitments moving. Overdue actions are called out first.</p></div><button className="button button-dark" onClick={() => setPage('bids')}>Open bid workspace <Glyph name="arrow" size={16} /></button></div>
              <div className="task-card">
                <div className="card-title-row"><div><h2>Due now</h2><p>{tasks.length} outstanding action{tasks.length === 1 ? '' : 's'} across your bids</p></div><select className="select-small" value={ownerFilter} onChange={(event) => setOwnerFilter(event.target.value)}><option value="">All owners</option>{taskOwnerNames.map((name) => <option key={name}>{name}</option>)}</select></div>
                {tasks.length ? <div className="task-list">{tasks.map((task) => <article className={task.overdue ? 'task-row overdue' : 'task-row'} key={`${task.request_id}-${task.next_action_date}`}><span className="task-icon"><Glyph name={task.overdue ? 'warning' : 'phone'} /></span><div className="task-main"><strong>{task.next_action}</strong><span>{task.company_name} <i>·</i> {task.package_name}</span></div><div className="task-owner"><span>OWNER</span>{task.owner_name}</div><div className="task-date"><span>{task.overdue ? 'OVERDUE' : 'DUE'}</span>{prettyDate(task.next_action_date)}</div><button className="task-done" onClick={() => perform(() => api(`/requests/${task.request_id}/activities`, { method: 'POST', body: { version: task.version, type: 'NOTE', notes: 'Follow-up task completed.', complete_task: true } }))}>Complete</button><button className="text-button" onClick={() => { selectBid(Number(task.bid_id)); setPage('bids'); }}>View bid <Glyph name="arrow" size={14} /></button></article>)}</div> : <EmptyState title="You’re all caught up" copy="Scheduled follow-ups for this bid will show up here." /> }
              </div>
            </section>
          ) : page === 'import' ? (
            <section>
              <div className="page-heading"><div><p className="eyebrow">BRING YOUR LOG WITH YOU</p><h1>Import quote log</h1><p className="page-subtitle">Preview a spreadsheet-style CSV before adding supplier requests to your bid.</p></div></div>
              <ImportPanel bid={currentBid} onImport={(rows) => perform(() => api('/import/bulk', { method: 'POST', body: { bid_id: selectedId, rows } }))} />
            </section>
          ) : page === 'report' ? (
            <section>
              <div className="page-heading"><div><p className="eyebrow">APPROVED PRICING ONLY</p><h1>Approved quotation report</h1><p className="page-subtitle">{reportData?.bid.project_name} · {reportData?.package_count} project items approved.</p></div><div className="heading-actions"><button className="button button-outline" onClick={() => downloadApprovedReport('csv').catch((error) => setBannerError(error.message))}><Glyph name="download" size={16} />Download CSV</button><button className="button button-dark" onClick={() => downloadApprovedReport('pdf').catch((error) => setBannerError(error.message))}><Glyph name="download" size={16} />Download PDF</button></div></div>
              {reportData && <ApprovedReport report={reportData} />}
            </section>
          ) : page === 'compare' ? (
            <section>
              <div className="page-heading"><div><p className="eyebrow">PRICE & SCOPE, SIDE BY SIDE</p><h1>Quote comparison</h1><p className="page-subtitle">{currentBid?.project_name || 'Select a bid'} · Supplier pricing, charges, exclusions and missing responses.</p></div><select className="select-small" aria-label="Select bid" value={selectedId || ''} onChange={(event) => selectBid(Number(event.target.value))}>{bids.map((bid) => <option key={bid.id} value={bid.id}>{bid.project_name}</option>)}</select></div>
              <ComparisonTable workspace={workspace} canApprove={canApproveQuotes} onApproval={reviewQuote} />
            </section>
          ) : (
            <>
              <div className="page-heading bid-heading">
                <div>
                  <p className="eyebrow">SUPPLIER ACCOUNTABILITY · {currentBid?.bid_number || 'ACTIVE BID'}</p>
                  <h1>{viewTitle}<span className="live-dot" /></h1>
                  <p className="page-subtitle">Find the missing quote, its owner and next action — at a glance.</p>
                </div>
                <div className="heading-actions">
                  <button className="button button-outline" onClick={exportCsv}><Glyph name="download" size={16} />Export log</button>
                  <button className="button button-outline" onClick={openApprovedReport}><Glyph name="file" size={16} />Approved report</button>
                  {canAddRequests && <>
                    <button className="button button-outline" onClick={() => { setBannerNotice(null); setModal({ type: 'request' }); }}><Glyph name="plus" size={17} />Log one response</button>
                    <button className="button button-dark" onClick={() => { setBannerNotice(null); setModal({ type: 'rfq' }); }}><Glyph name="plus" size={17} />Create RFQ</button>
                  </>}
                </div>
              </div>

              <div className="bid-context">
                <div className="project-select"><span className="project-mark">R</span><div><span className="project-overline">ACTIVE PROJECT</span><select aria-label="Select active bid" value={selectedId || ''} onChange={(event) => selectBid(Number(event.target.value))}>{bids.map((bid) => <option key={bid.id} value={bid.id}>{bid.project_name} · {bid.bid_number}</option>)}{!bids.length && <option value="">No active bids yet</option>}</select></div><span className="bid-status">ACTIVE</span></div>
                <div className="deadline-block"><span>BID SUBMISSION</span><strong>{prettyDate(currentBid?.bid_deadline)}</strong><small><Glyph name="clock" size={14} /> {currentBid ? daysUntil(currentBid.bid_deadline) : 'Create your first bid'}</small></div>
                <div className="bid-owner"><span>BID OWNER</span><div className="owner-avatar">{currentBid?.owner_name?.split(' ').map((part) => part[0]).slice(0, 2).join('') || '—'}</div><strong>{currentBid?.owner_name || 'Unassigned'}</strong></div>
              </div>
              {canEditBids && <div className="heading-actions project-lifecycle">
                <button className="button button-outline" disabled={!currentBid} onClick={() => setModal({ type: 'editBid' })}>Edit project</button>
                <button className="button button-outline" disabled={!currentBid} onClick={() => setModal({ type: 'duplicateBid' })}>Duplicate project</button>
                <button className="button button-outline" disabled={!currentBid} onClick={() => perform(() => api(`/bids/${selectedId}/archive`, { method: 'POST', body: { version: currentBid.version } })).catch(() => {})}>Archive project</button>
                <select className="select-small" aria-label="Archived projects" value={archivedBidId} onChange={(event) => setArchivedBidId(event.target.value)}>
                  <option value="">Select archived project</option>
                  {archivedBids.map((bid) => <option key={bid.id} value={bid.id}>{bid.project_name}</option>)}
                </select>
                <button className="button button-outline" disabled={!archivedBidId} onClick={() => {
                  const archivedBid = archivedBids.find((bid) => String(bid.id) === archivedBidId);
                  if (archivedBid) perform(() => api(`/bids/${archivedBid.id}/reopen`, { method: 'POST', body: { version: archivedBid.version } })).catch(() => {});
                }}>Reopen project</button>
              </div>}

              <div className="metrics-grid">
                {metrics.map((metric, index) => <article className={`metric-card metric-${metric.tone}`} key={metric.label}><div className="metric-label">{metric.label}<span className={`metric-indicator indicator-${metric.tone}`}>{index === 0 ? <Glyph name="grid" size={15} /> : index === 1 ? '↗' : index === 2 ? <Glyph name="clock" size={15} /> : <Glyph name="warning" size={15} />}</span></div><div className="metric-value">{loading ? '—' : metric.value}</div><div className="metric-note">{metric.note}</div></article>)}
              </div>

              <div className="risk-strip"><span className="risk-icon"><Glyph name="warning" size={17} /></span><span><strong>{currentBid?.critical_count || 0} critical package{Number(currentBid?.critical_count) === 1 ? '' : 's'} still missing pricing</strong><small>Escalate these gaps before bid day. Promises aren’t counted as received quotes.</small></span>{Number(currentBid?.critical_count) > 0 && <button className="text-button" onClick={() => setCriticalOnly(true)}>Review critical gaps <Glyph name="arrow" size={14} /></button>}</div>

              <section className="quote-log">
                <div className="log-heading"><div><p className="eyebrow">BID QUOTE LOG</p><h2>Supplier responses <span>{currentBid?.outstanding_count || 0} outstanding</span></h2></div>{canEditBids && <button className="button button-soft" onClick={() => setModal({ type: 'bid' })}><Glyph name="plus" size={16} />New bid</button>}</div>
                <div className="filters">
                  <label className="search-field"><Glyph name="search" size={17} /><input placeholder="Search supplier, package, owner..." value={query} onChange={(event) => setQuery(event.target.value)} /></label>
                  <select aria-label="Filter by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="OUTSTANDING">Outstanding</option><option value="ALL">All responses</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                  <select aria-label="Filter by owner" value={ownerFilter} onChange={(event) => setOwnerFilter(event.target.value)}><option value="">Every owner</option>{ownerNames.map((name) => <option key={name}>{name}</option>)}</select>
                  <select aria-label="Sort supplier responses" value={sortMode} onChange={(event) => setSortMode(event.target.value)}>
                    <option value="DEFAULT">Default order</option>
                    <option value="DUE">Quote due · earliest first</option>
                    <option value="SUPPLIER">Supplier · A to Z</option>
                    <option value="PACKAGE">Package · A to Z</option>
                    <option value="OWNER">Owner · A to Z</option>
                    <option value="STATUS">Status · A to Z</option>
                  </select>
                  <button className={criticalOnly ? 'critical-filter selected' : 'critical-filter'} onClick={() => setCriticalOnly(!criticalOnly)}><Glyph name="warning" size={15} />Critical only</button>
                </div>
                <RequestTable requests={filteredRequests} plugs={workspace?.plugs || []} onStatus={changeStatus} onAction={(type, request) => setModal({ type, request })} permissions={{ canFollowUp, canRecordQuotes, canAddPlugs }} />
                <div className="table-footer"><span>Showing <strong>{filteredRequests.length}</strong> of {workspace?.requests?.length || 0} supplier responses</span><span>Updated just now <i className="fresh-dot" /></span></div>
              </section>
            </>
          )}
          <footer className="app-footer"><span>QUOTEFLOW <i>·</i> KNOW EXACTLY WHO OWES YOU A QUOTE.</span><span className="demo-disclaimer">CUSTOMER PILOT · CONFIGURE HOSTING BEFORE LIVE BID DATA</span></footer>
        </div>
      </main>

      {modal && <Modal title={modalTitle(modal.type, modal.request)} onClose={() => !busy && setModal(null)}>
        {modal.type === 'bid' && <BidForm ownerName={session.display_name} busy={busy} onSubmit={(values) => perform(() => api('/bids', { method: 'POST', body: values }))} />}
        {modal.type === 'editBid' && <BidEditForm bid={currentBid} busy={busy} onSubmit={(values) => perform(() => api(`/bids/${selectedId}`, { method: 'PATCH', body: { ...values, version: currentBid.version } }))} />}
        {modal.type === 'duplicateBid' && <BidDuplicateForm bid={currentBid} ownerName={session.display_name} busy={busy} onSubmit={(values) => perform(() => api(`/bids/${selectedId}/duplicate`, { method: 'POST', body: values }))} />}
        {modal.type === 'request' && <RequestForm ownerName={session.display_name} bid={currentBid} bufferDays={bufferDays} busy={busy} onSubmit={(values) => perform(() => api('/requests', { method: 'POST', body: values }))} />}
        {modal.type === 'rfq' && <RfqForm
          ownerName={session.display_name}
          bid={currentBid}
          bufferDays={bufferDays}
          suppliers={suppliers}
          supplierProfiles={supplierProfiles}
          busy={busy}
          onSubmit={async (values) => {
            const result = await perform(() => api('/rfqs', { method: 'POST', body: values }));
            setBannerNotice(result);
          }}
        />}
        {modal.type === 'owner' && <OwnerForm request={modal.request} busy={busy} onSubmit={(values) => perform(() => api(`/requests/${modal.request.id}/owner`, { method: 'PATCH', body: { ...values, version: modal.request.version } }))} />}
        {modal.type === 'history' && <ActivityHistory request={modal.request} activities={workspace?.activities || []} attachments={workspace?.attachments || []} />}
        {modal.type === 'activity' && <ActivityForm request={modal.request} busy={busy} onSubmit={(values) => perform(() => api(`/requests/${modal.request.id}/activities`, { method: 'POST', body: { ...values, version: modal.request.version } }))} />}
        {modal.type === 'quote' && <QuoteForm request={modal.request} busy={busy} onSubmit={(values) => perform(() => api(`/requests/${modal.request.id}/quotes`, { method: 'POST', body: { ...values, version: modal.request.version } }))} />}
        {modal.type === 'plug' && <PlugForm request={modal.request} busy={busy} onSubmit={(values) => perform(() => api(`/requests/${modal.request.id}/plugs`, { method: 'POST', body: { ...values, version: modal.request.version } }))} />}
        {modal.type === 'attachment' && <AttachmentForm request={modal.request} busy={busy} onSubmit={(form) => perform(() => api(`/requests/${modal.request.id}/attachments`, { method: 'POST', body: form }))} />}
      </Modal>}
    </div>
  );
}

function AuthLoading() {
  return <main className="auth-page"><section className="auth-card"><div className="brand-icon"><Glyph name="logo" size={22} /></div><h1>Loading QuoteFlow</h1><p>Checking your secure workspace session…</p></section></main>;
}

function AuthFailure({ error, onRetry }) {
  return <main className="auth-page"><section className="auth-card"><div className="brand-icon"><Glyph name="warning" size={22} /></div><h1>Workspace unavailable</h1><p>{error}</p><button className="button button-dark" onClick={onRetry}>Retry connection</button></section></main>;
}

function AuthPage({ mode, onSignup, onSignIn }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [organizations, setOrganizations] = useState([]);
  const [organizationId, setOrganizationId] = useState('');
  const [credentials, setCredentials] = useState({ email: '', password: '' });
  const [signupRole, setSignupRole] = useState('OWNER_MANAGER');

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      if (mode === 'signup') {
        await onSignup(values);
      } else {
        const nextCredentials = { email: values.email, password: values.password, ...(organizationId ? { organization_id: organizationId } : {}) };
        const result = await onSignIn(nextCredentials);
        if (result.select_organization) {
          setCredentials(nextCredentials);
          setOrganizations(result.organizations);
          setOrganizationId(result.organizations[0]?.id || '');
        } else {
          setOrganizations([]);
        }
      }
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setBusy(false);
    }
  }

  return <main className="auth-page">
    <section className="auth-card">
      <a className="auth-brand" href="/"><span className="brand-icon"><Glyph name="logo" size={22} /></span><strong>Quote<span>Flow</span></strong></a>
      <p className="eyebrow">{mode === 'signup' ? 'FREE DURING LAUNCH' : 'SECURE WORKSPACE SIGN-IN'}</p>
      <h1>{mode === 'signup' ? 'Create your workspace' : 'Welcome back'}</h1>
      <p className="auth-copy">{mode === 'signup' ? 'Create your company account and start exploring QuoteFlow for free. Your workspace is separate from other companies.' : 'Sign in with the email address tied to your QuoteFlow invitation or account.'}</p>
      <form className="auth-form" onSubmit={submit}>
        {mode === 'signup' ? <>
          <label>Create account as<select name="signup_role" value={signupRole} onChange={(event) => setSignupRole(event.target.value)}><option value="OWNER_MANAGER">Owner / Manager</option><option value="LEAD_ESTIMATOR">Lead Estimator</option><option value="SUPPLIER">Supplier</option></select></label>
          <label>Company name<input name="company_name" required maxLength="180" autoComplete="organization" /></label>
          <label>Your name<input name="display_name" required maxLength="120" autoComplete="name" /></label>
          <label>Email<input name="email" type="email" required maxLength="254" autoComplete="email" /></label>
          <label>Password (12+ characters)<input name="password" type="password" minLength="12" maxLength="256" required autoComplete="new-password" /></label>
          {signupRole === 'SUPPLIER' && <>
            <label>Phone<input name="phone" type="tel" maxLength="50" autoComplete="tel" /></label>
            <div className="form-grid"><label>City<input name="location_city" maxLength="120" /></label><label>State / region<input name="location_region" maxLength="120" /></label></div>
            <div className="form-grid"><label>Postal code<input name="postal_code" maxLength="24" /></label><label>Country code<input name="country_code" maxLength="2" placeholder="US" /></label></div>
            <label>Applicable tax rate (%)<input name="applicable_tax_rate" type="number" min="0" max="100" step="0.0001" /></label>
            <label>Service areas<textarea name="service_areas" rows="2" placeholder={'Portland, Oregon\nSeattle, Washington'} /><small>Enter one city or region per line. Customers use these to match projects to your profile.</small></label>
          </>}
        </> : <>
          <label>Email<input name="email" type="email" required autoComplete="username" value={credentials.email} onChange={(event) => setCredentials({ ...credentials, email: event.target.value })} /></label>
          <label>Password<input name="password" type="password" required autoComplete="current-password" value={credentials.password} onChange={(event) => setCredentials({ ...credentials, password: event.target.value })} /></label>
          {organizations.length > 0 && <label>Company workspace<select value={organizationId} onChange={(event) => setOrganizationId(event.target.value)}>{organizations.map((organization) => <option value={organization.id} key={organization.id}>{organization.name}</option>)}</select></label>}
        </>}
        {error && <div className="form-error" role="alert">{error}</div>}
        <button className="button button-dark auth-submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'signup' ? 'Create free account' : organizations.length ? 'Continue to workspace' : 'Sign in'}</button>
      </form>
      <p className="auth-footnote">{mode === 'signup' ? 'No credit card required. Suppliers and teammates can be invited after you create your workspace.' : 'Supplier access is by invitation and is limited to that supplier’s assigned quote requests.'}</p>
      <p className="auth-switch">{mode === 'signup' ? <>Already have an account? <a href="/login">Sign in</a></> : <>New to QuoteFlow? <a href="/signup">Create an account — explore for free</a></>}</p>
    </section>
  </main>;
}

function InvitationPage({ token, session, onSignIn, onAccepted }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [invitation, setInvitation] = useState(null);
  const [showExistingLogin, setShowExistingLogin] = useState(false);
  const [organizations, setOrganizations] = useState([]);
  const [organizationId, setOrganizationId] = useState('');
  const [loginValues, setLoginValues] = useState({ email: '', password: '' });
  const [displayName, setDisplayName] = useState(session?.display_name || '');

  useEffect(() => {
    let active = true;
    api(`/auth/invitations/${encodeURIComponent(token)}`)
      .then((result) => {
        if (active) {
          setInvitation(result.invitation);
          setLoginValues((values) => ({ ...values, email: result.invitation.email }));
          setDisplayName(session?.email?.toLowerCase() === result.invitation.email.toLowerCase()
            ? session.display_name
            : result.invitation.display_name);
        }
      })
      .catch((loadError) => {
        if (active) setError(loadError.message);
      });
    return () => { active = false; };
  }, [session?.display_name, session?.email, token]);

  const sessionMatchesInvitation = invitation
    && session?.email?.toLowerCase() === invitation.email.toLowerCase();

  async function accept(values = {}) {
    setBusy(true);
    setError('');
    try {
      const result = await api('/auth/accept-invitation', {
        method: 'POST',
        body: { token, ...values }
      });
      onAccepted(result.user);
    } catch (acceptError) {
      setError(acceptError.message);
      if (acceptError.status === 409 && acceptError.message.includes('already has an account')) {
        setShowExistingLogin(true);
      }
    } finally {
      setBusy(false);
    }
  }

  async function signInExisting(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const credentials = { ...loginValues, ...(organizationId ? { organization_id: organizationId } : {}) };
      const result = await onSignIn(credentials);
      if (result.select_organization) {
        setOrganizations(result.organizations);
        setOrganizationId(result.organizations[0]?.id || '');
        return;
      }
      const accepted = await api('/auth/accept-invitation', { method: 'POST', body: { token } });
      onAccepted(accepted.user);
    } catch (signInError) {
      setError(signInError.message);
    } finally {
      setBusy(false);
    }
  }

  return <main className="auth-page"><section className="auth-card">
    <a className="auth-brand" href="/"><span className="brand-icon"><Glyph name="logo" size={22} /></span><strong>Quote<span>Flow</span></strong></a>
    <p className="eyebrow">PRIVATE QUOTEFLOW INVITATION</p>
    <h1>Join a QuoteFlow workspace</h1>
    {!invitation && error && <div className="form-error" role="alert">{error}</div>}
    {!invitation && !error && <p className="auth-copy">Checking your invitation link…</p>}
    {invitation && <>
      <p className="auth-copy">You’re invited to join <strong>{invitation.organization_name}</strong> as a {ROLE_LABELS[invitation.role]}. Supplier accounts only see RFQs addressed to their supplier record.</p>
      <p className="auth-footnote">Invitation for {invitation.email}</p>
    </>}
    {invitation && showExistingLogin ? (
      <form className="auth-form" onSubmit={signInExisting}>
        <label>Email<input type="email" required autoComplete="username" value={loginValues.email} onChange={(event) => setLoginValues({ ...loginValues, email: event.target.value })} /></label>
        <label>Password<input type="password" required autoComplete="current-password" value={loginValues.password} onChange={(event) => setLoginValues({ ...loginValues, password: event.target.value })} /></label>
        {organizations.length > 0 && <label>Company workspace<select value={organizationId} onChange={(event) => setOrganizationId(event.target.value)}>{organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}</select></label>}
        {error && <div className="form-error" role="alert">{error}</div>}
        <button className="button button-dark auth-submit" disabled={busy}>{busy ? 'Please wait…' : organizations.length ? 'Continue and accept' : 'Sign in and accept'}</button>
      </form>
    ) : invitation && sessionMatchesInvitation ? (
      <form className="auth-form" onSubmit={(event) => {
        event.preventDefault();
        accept({ display_name: displayName });
      }}>
        <label>Your name<input name="display_name" required maxLength="120" autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} /></label>
        {error && <div className="form-error" role="alert">{error}</div>}
        <button className="button button-dark auth-submit" disabled={busy}>{busy ? 'Accepting…' : 'Accept invitation'}</button>
      </form>
    ) : invitation ? (
      <form className="auth-form" onSubmit={(event) => {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(event.currentTarget).entries());
        accept(values);
      }}>
        <label>Your name<input name="display_name" required maxLength="120" autoComplete="name" defaultValue={invitation.display_name} /></label>
        <label>Create password (12+ characters)<input name="password" type="password" minLength="12" maxLength="256" required autoComplete="new-password" /></label>
        {error && <div className="form-error" role="alert">{error}</div>}
        <button className="button button-dark auth-submit" disabled={busy}>{busy ? 'Accepting…' : 'Create account and accept'}</button>
        <button type="button" className="text-button invite-signin" onClick={() => setShowExistingLogin(true)}>Already have a QuoteFlow account? Sign in</button>
      </form>
    ) : null}
    <p className="auth-footnote">Invitation links expire after 72 hours. If this invitation was not meant for you, close this page.</p>
  </section></main>;
}

function TeamAccess() {
  const [suppliers, setSuppliers] = useState([]);
  const [role, setRole] = useState('LEAD_ESTIMATOR');
  const [invitation, setInvitation] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    api('/suppliers').then((result) => setSuppliers(result.suppliers)).catch((loadError) => setError(loadError.message));
  }, []);

  async function invite(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setInvitation(null);
    setCopied(false);
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries());
    try {
      const result = await api('/auth/invitations', { method: 'POST', body: values });
      setInvitation(result.invitation);
      form.reset();
      setRole('LEAD_ESTIMATOR');
    } catch (inviteError) {
      setError(inviteError.message);
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(invitation.invite_url);
      setCopied(true);
    } catch {
      setError('Clipboard access is unavailable. Select and copy the invitation URL below.');
    }
  }

  return <div className="task-card access-card">
    <h2>Invite a teammate or supplier</h2>
    <p>Invitations expire in 72 hours. QuoteFlow emails the recipient when SMTP is configured; if delivery is unavailable, you can share the one-time link manually.</p>
    <form className="access-form" onSubmit={invite}>
      <label>Name<input name="display_name" required maxLength="120" /></label>
      <label>Email<input name="email" type="email" required maxLength="254" /></label>
      <label>Role<select name="role" value={role} onChange={(event) => { setRole(event.target.value); setInvitation(null); }}>
        <option value="LEAD_ESTIMATOR">Lead estimator</option><option value="ESTIMATOR">Estimator</option>
        <option value="PROCUREMENT_COORDINATOR">Procurement coordinator</option><option value="PROCUREMENT_MANAGER">Procurement manager</option>
        <option value="OWNER_MANAGER">Owner / manager</option><option value="SUPPLIER">Supplier</option>
      </select></label>
      {role === 'SUPPLIER' && <label>Supplier account<select name="supplier_id" required defaultValue=""><option value="" disabled>Select supplier</option>{suppliers.map((supplier) => <option value={supplier.id} key={supplier.id}>{supplier.company_name}{supplier.email ? ` · ${supplier.email}` : ''}</option>)}</select></label>}
      {error && <div className="form-error" role="alert">{error}</div>}
      <button className="button button-dark" disabled={busy}>{busy ? 'Creating link…' : 'Create invitation link'}</button>
    </form>
    {invitation && <div className="invite-link-box" role="status">
      <strong>{invitation.delivery === 'sent' ? 'Invitation email sent' : 'Invitation created; email not sent'}</strong>
      <span>{invitation.delivery_message} One-time link for {invitation.email}:</span>
      <input readOnly value={invitation.invite_url} aria-label="Invitation URL" />
      <button className="button button-outline" onClick={copyLink}>{copied ? 'Copied' : 'Copy invitation link'}</button>
    </div>}
  </div>;
}

function groupSupplierRequests(requests) {
  const groups = new Map();
  for (const request of requests) {
    const key = request.rfq_batch_id ? `rfq-${request.rfq_batch_id}` : `request-${request.id}`;
    if (!groups.has(key)) groups.set(key, { id: request.rfq_batch_id || null, requests: [] });
    groups.get(key).requests.push(request);
  }
  return [...groups.values()];
}

function supplierRfqStatus(requests) {
  const statuses = new Set(requests.map((request) => request.status));
  if (statuses.size === 1) return requests[0].status;
  if (statuses.has('RECEIVED') || statuses.has('DECLINED')) return 'PARTIAL';
  if (statuses.has('ACKNOWLEDGED') || statuses.has('PROMISED') || statuses.has('PARTIAL')) return 'ACKNOWLEDGED';
  return 'SENT';
}

function SupplierProfilePanel({ profile, catalog, onRefresh }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [areas, setAreas] = useState(profile.service_areas.join('\n'));

  useEffect(() => setAreas(profile.service_areas.join('\n')), [profile]);

  async function saveProfile(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await api('/supplier/profile', {
        method: 'PUT',
        body: {
          ...values,
          service_areas: areas.split(/\r?\n/).map((area) => area.trim()).filter(Boolean)
        }
      });
      await onRefresh();
      setSuccess('Supplier profile updated.');
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setBusy(false);
    }
  }

  async function addItem(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries());
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const { item_id: itemId } = await api('/supplier/catalog', {
        method: 'POST',
        body: {
          ...values,
          price: values.price === '' ? null : Number(values.price),
          tax_rate: values.tax_rate === '' ? null : Number(values.tax_rate)
        }
      });
      const image = form.elements.namedItem('image').files?.[0];
      if (image) {
        const upload = new FormData();
        upload.append('file', image);
        await api(`/supplier/catalog/${itemId}/image`, { method: 'POST', body: upload });
      }
      form.reset();
      await onRefresh();
      setSuccess('Catalog item added.');
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setBusy(false);
    }
  }

  async function updateItem(event, item) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await api(`/supplier/catalog/${item.id}`, {
        method: 'PUT',
        body: {
          ...values,
          price: values.price === '' ? null : Number(values.price),
          tax_rate: values.tax_rate === '' ? null : Number(values.tax_rate)
        }
      });
      const image = event.currentTarget.elements.namedItem('image').files?.[0];
      if (image) {
        const upload = new FormData();
        upload.append('file', image);
        await api(`/supplier/catalog/${item.id}/image`, { method: 'POST', body: upload });
      }
      await onRefresh();
      setSuccess('Catalog item updated.');
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteItem(item) {
    if (!window.confirm(`Remove ${item.item_name} from your catalog?`)) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await api(`/supplier/catalog/${item.id}`, { method: 'DELETE' });
      await onRefresh();
      setSuccess('Catalog item removed.');
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="supplier-profile-panel">
    <div className="supplier-profile-heading"><div><p className="eyebrow">YOUR MARKETPLACE PROFILE</p><h2>Supplier profile & product catalog</h2><p>Customers discover this profile using catalog relevance and your project service areas.</p></div></div>
    {error && <div className="form-error" role="alert">{error}</div>}
    {success && <div className="success-note" role="status">{success}</div>}
    <form className="supplier-profile-form" onSubmit={saveProfile}>
      <div className="form-grid"><Field name="company_name" label="Company name" required defaultValue={profile.company_name} /><Field name="contact_name" label="Contact name" required defaultValue={profile.contact_name} /></div>
      <div className="form-grid"><label className="field"><span>Account email</span><input value={profile.email} readOnly /></label><Field name="phone" label="Phone" defaultValue={profile.phone || ''} /></div>
      <div className="form-grid"><Field name="location_city" label="City" defaultValue={profile.location_city || ''} /><Field name="location_region" label="State / region" defaultValue={profile.location_region || ''} /></div>
      <div className="form-grid"><Field name="postal_code" label="Postal code" defaultValue={profile.postal_code || ''} /><Field name="country_code" label="Country code" defaultValue={profile.country_code || ''} placeholder="US" /></div>
      <Field name="applicable_tax_rate" label="Default applicable tax rate (%)" type="number" min="0" step="0.0001" defaultValue={profile.applicable_tax_rate ?? ''} />
      <label className="field"><span>Service areas <i>*</i></span><textarea rows="3" value={areas} onChange={(event) => setAreas(event.target.value)} placeholder="One city, region or service area per line" /><small>Use names that overlap the location shown on customer projects.</small></label>
      <button className="button button-dark" disabled={busy}>{busy ? 'Saving…' : 'Save supplier profile'}</button>
    </form>
    <div className="supplier-catalog-heading"><h3>Your catalog</h3><span>{catalog.length} item{catalog.length === 1 ? '' : 's'}</span></div>
    <form className="supplier-catalog-form" onSubmit={addItem}>
      <strong>Add a product or service</strong>
      <div className="form-grid"><Field name="item_name" label="Item name" required /><Field name="unit_of_measure" label="Unit" placeholder="each, LF, lot" /></div>
      <Field name="description" label="Description" required><textarea name="description" rows="2" maxLength="20000" required /></Field>
      <div className="form-grid"><Field name="price" label="Price (optional)" type="number" min="0" step="0.01" /><Field name="currency" label="Currency" defaultValue="USD" /></div>
      <div className="form-grid"><Field name="tax_rate" label="Item tax rate (%)" type="number" min="0" step="0.0001" /><Field name="image" label="Product image (PNG or JPEG)" type="file" /></div>
      <button className="button button-dark" disabled={busy}>{busy ? 'Saving…' : 'Add catalog item'}</button>
    </form>
    <div className="supplier-catalog-list">{catalog.map((item) => <details className="supplier-catalog-item" key={item.id}>
      <summary>{item.image_url && <img src={`${API_URL}${item.image_url}`} alt="" />}<span><strong>{item.item_name}</strong><small>{item.price === null ? 'Price on request' : `${formatCurrency(item.price, item.currency)} · ${item.currency}`}</small></span><span className="catalog-edit-label">Edit</span></summary>
      <form onSubmit={(event) => updateItem(event, item)}>
        <div className="form-grid"><Field name="item_name" label="Item name" required defaultValue={item.item_name} /><Field name="unit_of_measure" label="Unit" defaultValue={item.unit_of_measure || ''} /></div>
        <Field name="description" label="Description" required><textarea name="description" rows="2" maxLength="20000" required defaultValue={item.description} /></Field>
        <div className="form-grid"><Field name="price" label="Price (optional)" type="number" min="0" step="0.01" defaultValue={item.price ?? ''} /><Field name="currency" label="Currency" defaultValue={item.currency} /></div>
        <div className="form-grid"><Field name="tax_rate" label="Item tax rate (%)" type="number" min="0" step="0.0001" defaultValue={item.tax_rate ?? ''} /><Field name="image" label="Replace image (PNG or JPEG)" type="file" /></div>
        <div className="form-actions"><button type="button" className="button button-outline" disabled={busy} onClick={() => deleteItem(item)}>Remove item</button><button className="button button-dark" disabled={busy}>{busy ? 'Saving…' : 'Save item'}</button></div>
      </form>
    </details>)}</div>
  </section>;
}

function DocumentRoom({ bid, documents, events, canManage, busy, onUpload, onDelete }) {
  const [actionError, setActionError] = useState('');
  const bidDocuments = bid ? documents.filter((document) => Number(document.bid_id) === Number(bid.id)) : [];
  const documentIds = new Set(bidDocuments.map((document) => Number(document.id)));
  const bidEvents = events.filter((event) => documentIds.has(Number(event.document_id)));

  async function submitUpload(event) {
    event.preventDefault();
    setActionError('');
    const form = event.currentTarget;
    const values = new FormData(form);
    values.set('supplier_access', String(form.elements.namedItem('supplier_access').checked));
    try {
      await onUpload(values);
      form.reset();
    } catch (error) {
      setActionError(error.message);
    }
  }

  async function removeDocument(document) {
    if (!window.confirm(`Remove ${document.original_name} from this project?`)) return;
    setActionError('');
    try {
      await onDelete(document);
    } catch (error) {
      setActionError(error.message);
    }
  }

  return <div className="plan-room">
    {actionError && <div className="form-error" role="alert">{actionError}</div>}
    {canManage && <form className="document-upload task-card" onSubmit={submitUpload}>
      <div className="card-title-row"><div><h2>Add project document</h2><p>PDF, Excel, CSV, PNG or JPEG · up to 10 MB</p></div></div>
      <div className="document-upload-fields">
        <label className="field"><span>File *</span><input type="file" name="file" accept=".pdf,.xlsx,.xls,.csv,.png,.jpg,.jpeg" required disabled={busy || !bid} /></label>
        <label className="field"><span>Category</span><select name="category" defaultValue="Plans" disabled={busy || !bid}><option>Plans</option><option>Specifications</option><option>Addenda</option><option>Schedule</option><option>Other</option></select></label>
        <label className="field"><span>Revision</span><input name="revision" maxLength="80" placeholder="e.g. Rev 2" disabled={busy || !bid} /></label>
      </div>
      <label className="check-field"><input type="checkbox" name="supplier_access" disabled={busy || !bid} /><span><strong>Share with suppliers invited to this project</strong><small>Only suppliers with a sent RFQ for this project can access shared documents.</small></span></label>
      <div className="document-upload-actions"><button className="button button-dark" disabled={busy || !bid}><Glyph name="upload" size={16} />{busy ? 'Uploading…' : 'Upload document'}</button></div>
    </form>}
    <section className="document-list task-card">
      <div className="card-title-row"><div><h2>{bid?.project_name || 'Select a project'}</h2><p>{bidDocuments.length} document{bidDocuments.length === 1 ? '' : 's'} in the plan room</p></div></div>
      {!bid ? <EmptyState title="No project selected" copy="Create or select a project to manage its plan room." /> : bidDocuments.length ? <div className="document-rows">{bidDocuments.map((document) => {
        const docEvents = bidEvents.filter((event) => Number(event.document_id) === Number(document.id));
        return <article className="document-row" key={document.id}>
          <span className="document-icon"><Glyph name="file" size={18} /></span>
          <div className="document-main"><strong>{document.original_name}</strong><span>{document.category}{document.revision ? ` · ${document.revision}` : ''} · {Math.max(1, Math.ceil(Number(document.size_bytes) / 1024))} KB</span><small>Added by {document.uploaded_by_name}</small></div>
          <span className={document.supplier_access ? 'document-access shared' : 'document-access'}>{document.supplier_access ? 'Supplier shared' : 'Internal only'}</span>
          <div className="document-actions"><a className="text-button" href={`${API_URL}/bids/${bid.id}/documents/${document.id}/view`} target="_blank" rel="noreferrer">View</a><a className="text-button" href={`${API_URL}/bids/${bid.id}/documents/${document.id}/download`}>Download</a>{canManage && <button className="text-button document-remove" disabled={busy} onClick={() => removeDocument(document)}>Remove</button>}</div>
          {docEvents.length > 0 && <div className="document-events"><strong>Recent access</strong>{docEvents.slice(0, 3).map((event, index) => <span key={`${event.document_id}-${event.created_at}-${index}`}>{event.display_name} {event.event_type.toLowerCase()} · {new Date(event.created_at).toLocaleString()}</span>)}</div>}
        </article>;
      })}</div> : <EmptyState title="No project documents yet" copy={canManage ? 'Upload plans, specifications or addenda to start the project plan room.' : 'Project documents will appear here when they are shared with your team.'} />}
    </section>
  </div>;
}

function SupplierDocumentList({ documents }) {
  return <section className="supplier-documents task-card">
    <div className="card-title-row"><div><h2>Shared project documents</h2><p>Documents shared by customers who invited you to an RFQ.</p></div></div>
    {documents.length ? <div className="document-rows">{documents.map((document) => <article className="document-row" key={document.id}>
      <span className="document-icon"><Glyph name="file" size={18} /></span>
      <div className="document-main"><strong>{document.original_name}</strong><span>{document.project_name} · {document.category}{document.revision ? ` · ${document.revision}` : ''}</span><small>{Math.max(1, Math.ceil(Number(document.size_bytes) / 1024))} KB</small></div>
      <div className="document-actions"><a className="text-button" href={`${API_URL}/supplier/documents/${document.id}/view`} target="_blank" rel="noreferrer">View</a><a className="text-button" href={`${API_URL}/supplier/documents/${document.id}/download`}>Download</a></div>
    </article>)}</div> : <p className="supplier-documents-empty">No project documents have been shared with you yet.</p>}
  </section>;
}

function SupplierPortal({ session, onLogout }) {
  const [requests, setRequests] = useState([]);
  const [quotes, setQuotes] = useState([]);
  const [attachments, setAttachments] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [supplierProfile, setSupplierProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [quoteRequestId, setQuoteRequestId] = useState(null);
  const refresh = useCallback(async () => {
    const [result, profileData, documentData] = await Promise.all([
      api('/supplier/requests'),
      session.supplier_profile_id ? api('/supplier/profile') : Promise.resolve(null),
      api('/supplier/documents')
    ]);
    setRequests(result.requests);
    setQuotes(result.quotes);
    setAttachments(result.attachments);
    setSupplierProfile(profileData);
    setDocuments(documentData.documents);
  }, [session.supplier_profile_id]);
  useEffect(() => {
    refresh().catch((loadError) => setError(loadError.message)).finally(() => setLoading(false));
  }, [refresh]);

  async function runForRequest(request, action) {
    setBusyId(request.id);
    setError('');
    try {
      await action();
      await refresh();
      setQuoteRequestId(null);
    } catch (actionError) {
      setError(actionError.message);
    } finally {
      setBusyId(null);
    }
  }

  const companyName = requests[0]?.company_name || 'Supplier workspace';
  const requestGroups = groupSupplierRequests(requests);

  async function runForRfq(group, action) {
    setBusyId(`rfq-${group.id}`);
    setError('');
    try {
      await action();
      await refresh();
    } catch (actionError) {
      setError(actionError.message);
    } finally {
      setBusyId(null);
    }
  }

  return <main className="supplier-shell">
    <header className="supplier-topbar">
      <a className="auth-brand" href="/"><span className="brand-icon"><Glyph name="logo" size={22} /></span><strong>Quote<span>Flow</span></strong></a>
      <div><span className="supplier-name">{session.display_name} · Supplier</span><button className="button button-outline" onClick={onLogout}>Sign out</button></div>
    </header>
    <section className="supplier-content">
      <p className="eyebrow">SUPPLIER QUOTE PORTAL · {companyName}</p>
      <h1>Your quote requests</h1>
      <p className="auth-copy">Review each invited package, acknowledge the request, and submit or revise your quotation. Your account cannot access other suppliers’ pricing or the customer’s internal estimates.</p>
      {error && <div className="alert" role="alert"><Glyph name="warning" size={17} />{error}</div>}
      {supplierProfile && <SupplierProfilePanel profile={supplierProfile.profile} catalog={supplierProfile.catalog} onRefresh={refresh} />}
      <SupplierDocumentList documents={documents} />
      {loading ? <div className="task-card"><p>Loading assigned requests…</p></div> : requests.length ? <div className="supplier-request-list">
        {requestGroups.map((group) => group.id ? <section className="supplier-rfq-group" key={`rfq-${group.id}`}>
          <header className="supplier-rfq-heading">
            <div><p className="eyebrow">{group.requests[0].project_name}</p><h2>Request for quote · {group.requests.length} item{group.requests.length === 1 ? '' : 's'}</h2><p>Quote requested by <strong>{prettyDate(group.requests[0].requested_due_date)}</strong> · Bid submission {prettyDate(group.requests[0].bid_deadline)}</p></div>
            <span className={`status-pill status-${supplierRfqStatus(group.requests).toLowerCase()}`}><i />{STATUS_LABELS[supplierRfqStatus(group.requests)] || supplierRfqStatus(group.requests)}</span>
            <div className="supplier-rfq-actions">
              {group.requests.some((request) => request.status === 'SENT') && <button className="button button-outline" disabled={busyId === `rfq-${group.id}`} onClick={() => runForRfq(group, () => api(`/supplier/rfqs/${group.id}/acknowledge`, { method: 'POST', body: {} }))}>Acknowledge RFQ</button>}
              {group.requests.some((request) => ['SENT', 'ACKNOWLEDGED', 'PROMISED', 'PARTIAL'].includes(request.status)) && <button className="text-button supplier-decline" disabled={busyId === `rfq-${group.id}`} onClick={() => {
                if (window.confirm('Decline this RFQ? The customer will see your response.')) {
                  runForRfq(group, () => api(`/supplier/rfqs/${group.id}/decline`, { method: 'POST', body: {} }));
                }
              }}>Decline RFQ</button>}
            </div>
          </header>
          <div className="supplier-rfq-items">{group.requests.map((request) => <SupplierRequestCard
            key={request.id}
            request={request}
            grouped
            quotes={quotes.filter((quote) => Number(quote.quote_request_id) === Number(request.id))}
            attachments={attachments.filter((file) => Number(file.quote_request_id) === Number(request.id))}
            busy={busyId === request.id}
            quoteOpen={quoteRequestId === request.id}
            onToggleQuote={() => setQuoteRequestId(quoteRequestId === request.id ? null : request.id)}
            onSubmitQuote={(values) => runForRequest(request, () => api(`/supplier/requests/${request.id}/quote`, { method: 'POST', body: { ...values, version: request.version } }))}
            onUpload={(form) => runForRequest(request, () => api(`/requests/${request.id}/attachments`, { method: 'POST', body: form }))}
          />)}</div>
        </section> : <SupplierRequestCard
          key={group.requests[0].id}
          request={group.requests[0]}
          quotes={quotes.filter((quote) => Number(quote.quote_request_id) === Number(group.requests[0].id))}
          attachments={attachments.filter((file) => Number(file.quote_request_id) === Number(group.requests[0].id))}
          busy={busyId === group.requests[0].id}
          quoteOpen={quoteRequestId === group.requests[0].id}
          onAcknowledge={() => runForRequest(group.requests[0], () => api(`/supplier/requests/${group.requests[0].id}/acknowledge`, { method: 'POST', body: {} }))}
          onDecline={() => {
            if (window.confirm(`Decline the request for ${group.requests[0].package_name}? The customer will see your response.`)) {
              runForRequest(group.requests[0], () => api(`/supplier/requests/${group.requests[0].id}/decline`, { method: 'POST', body: { reason: 'Supplier declined through the portal.' } }));
            }
          }}
          onToggleQuote={() => setQuoteRequestId(quoteRequestId === group.requests[0].id ? null : group.requests[0].id)}
          onSubmitQuote={(values) => runForRequest(group.requests[0], () => api(`/supplier/requests/${group.requests[0].id}/quote`, { method: 'POST', body: { ...values, version: group.requests[0].version } }))}
          onUpload={(form) => runForRequest(group.requests[0], () => api(`/requests/${group.requests[0].id}/attachments`, { method: 'POST', body: form }))}
        />)}
      </div> : <div className="task-card"><EmptyState title="No active quote requests" copy="When a customer invites your supplier account to an RFQ, it will appear here." /></div>}
      <footer className="app-footer"><span>QUOTEFLOW <i>·</i> SUPPLIER PORTAL</span><span>ACCESS LIMITED TO YOUR INVITED RFQS</span></footer>
    </section>
  </main>;
}

function SupplierRequestCard({ request, grouped = false, quotes, attachments, busy, quoteOpen, onAcknowledge, onDecline, onToggleQuote, onSubmitQuote, onUpload }) {
  const isClosed = ['DECLINED'].includes(request.status);
  return <article className="supplier-request-card">
    <div className="supplier-request-heading"><div>{!grouped && <p className="eyebrow">{request.project_name}</p>}<h2>{request.package_name}</h2>{!grouped && <p>Quote requested by <strong>{prettyDate(request.requested_due_date)}</strong> · Bid submission {prettyDate(request.bid_deadline)}</p>}</div>{!grouped && <span className={`status-pill status-${request.status.toLowerCase()}`}><i />{STATUS_LABELS[request.status] || request.status}</span>}</div>
    {(request.scope_description || request.specification_reference || request.quantity || request.delivery_location || request.supplier_instructions || Object.keys(request.not_applicable_reasons || {}).length > 0) && <section className="supplier-scope">
      {request.scope_description && <p>{request.scope_description}</p>}
      <div>{request.specification_reference && <span><strong>Reference</strong>{request.specification_reference}</span>}{request.quantity && <span><strong>Quantity</strong>{request.quantity} {request.unit_of_measure || ''}</span>}{request.delivery_location && <span><strong>Delivery</strong>{request.delivery_location}</span>}</div>
      {request.supplier_instructions && <p><strong>Quote instructions:</strong> {request.supplier_instructions}</p>}
      {Object.entries(request.not_applicable_reasons || {}).map(([field, reason]) => <p key={field}><strong>{field.replaceAll('_', ' ')} not applicable:</strong> {reason}</p>)}
    </section>}
    {quotes.length > 0 && <section className="supplier-own-quotes"><h3>Your submitted quotations</h3>{quotes.map((quote) => <div key={quote.id}><strong>{formatCurrency(quote.amount, quote.currency)}</strong><span>Tax {formatCurrency(quote.taxes, quote.currency)} · Freight {formatCurrency(quote.freight, quote.currency)} · Installation {formatCurrency(quote.installation, quote.currency)}</span><small>Approval: {quote.approval_status || 'PENDING'}{quote.approval_note ? ` · ${quote.approval_note}` : ''}</small>{quote.exclusions && <small>Exclusions: {quote.exclusions}</small>}</div>)}</section>}
    {attachments.length > 0 && <section className="supplier-own-quotes"><h3>Documents</h3>{attachments.map((file) => <a key={file.id} href={`${API_URL}/attachments/${file.id}/download`} target="_blank" rel="noreferrer"><Glyph name="file" size={15} />{file.original_name}</a>)}</section>}
    {!isClosed && <div className="supplier-actions">
      {!grouped && request.status === 'SENT' && <button className="button button-outline" disabled={busy} onClick={onAcknowledge}>Acknowledge RFQ</button>}
      <button className="button button-dark" disabled={busy} onClick={onToggleQuote}>{quotes.length ? 'Submit revised quote' : 'Submit quotation'}</button>
      {!grouped && request.status !== 'RECEIVED' && <button className="text-button supplier-decline" disabled={busy} onClick={onDecline}>Decline request</button>}
    </div>}
    {!isClosed && <label className="supplier-upload">Attach quote document (PDF, Excel, CSV, PNG or JPEG)<input type="file" accept=".pdf,.xlsx,.xls,.csv,.png,.jpg,.jpeg" disabled={busy} onChange={(event) => {
      const file = event.target.files?.[0];
      if (!file) return;
      const form = new FormData();
      form.append('file', file);
      onUpload(form);
      event.target.value = '';
    }} /></label>}
    {quoteOpen && <SupplierQuoteForm request={request} busy={busy} onCancel={onToggleQuote} onSubmit={onSubmitQuote} />}
  </article>;
}

function SupplierQuoteForm({ request, busy, onCancel, onSubmit }) {
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    setError('');
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      await onSubmit({ ...values, amount: Number(values.amount), taxes: Number(values.taxes || 0), freight: Number(values.freight || 0), installation: Number(values.installation || 0) });
    } catch (submitError) {
      setError(submitError.message);
    }
  }
  return <form className="supplier-quote-form" onSubmit={submit}>
    <h3>Quotation details · {request.package_name}</h3>
    <div className="form-grid"><Field name="amount" label="Quoted amount" type="number" min="0" step="0.01" required /><Field name="currency" label="Currency" defaultValue="USD" required /></div>
    <div className="form-grid"><Field name="taxes" label="Tax" type="number" min="0" step="0.01" defaultValue="0" /><Field name="freight" label="Freight" type="number" min="0" step="0.01" defaultValue="0" /></div>
    <div className="form-grid"><Field name="installation" label="Installation" type="number" min="0" step="0.01" defaultValue="0" /><Field name="delivery_terms" label="Delivery terms" /></div>
    <Field name="exclusions" label="Exclusions / scope notes" />
    {error && <div className="form-error" role="alert">{error}</div>}
    <div className="form-actions"><button type="button" className="button button-outline" onClick={onCancel} disabled={busy}>Cancel</button><button type="submit" className="button button-dark" disabled={busy}>{busy ? 'Submitting…' : 'Submit quotation'}</button></div>
  </form>;
}

function daysUntil(value) {
  if (!value) return 'Deadline not set';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const deadline = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  const days = Math.ceil((deadline - today) / 86400000);
  if (days < 0) return `${Math.abs(days)} days overdue`;
  if (days === 0) return 'Due today';
  return `${days} days remaining`;
}

function modalTitle(type, request) {
  const titles = { bid: 'Create a bid', editBid: 'Edit project details', duplicateBid: 'Duplicate project', location: 'Project service location', request: 'Add supplier response', rfq: 'Create an RFQ', owner: 'Reassign request owner', history: 'Supplier activity history', activity: 'Log supplier follow-up', quote: 'Record quotation', plug: 'Add plug estimate', attachment: 'Attach supplier document' };
  return type === 'history' || type === 'activity' || type === 'quote' || type === 'plug' || type === 'attachment'
    ? `${titles[type]} · ${request?.company_name || ''}`
    : titles[type];
}

function Field({ label, name, type = 'text', required = false, defaultValue = '', placeholder = '', hint, min, step, children }) {
  return <label className="field"><span>{label}{required && <i> *</i>}</span>{children || <input type={type} name={name} defaultValue={defaultValue} placeholder={placeholder} required={required} min={min} step={step} />}{hint && <small>{hint}</small>}</label>;
}

function FormActions({ onCancel, busy, submit = 'Save' }) {
  return <div className="form-actions"><button type="button" className="button button-outline" onClick={onCancel} disabled={busy}>Cancel</button><button type="submit" className="button button-dark" disabled={busy}>{busy ? 'Saving…' : submit}</button></div>;
}

function ModalForm({ children, onSubmit, onCancel, busy, submit }) {
  const [localError, setLocalError] = useState('');
  async function handleSubmit(event) {
    event.preventDefault();
    setLocalError('');
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries());
    try {
      await onSubmit(values, form);
    } catch (error) {
      setLocalError(error.message);
    }
  }
  return <form className="modal-form" onSubmit={handleSubmit} noValidate>
    {localError && <div className="form-error" role="alert">{localError}</div>}
    {children}
    <FormActions onCancel={onCancel} busy={busy} submit={submit} />
  </form>;
}

function BidForm({ onSubmit, busy, ownerName }) {
  return <ModalForm onSubmit={onSubmit} busy={busy} submit="Create bid">
    <p className="form-intro">Create one bid workspace for your team’s supplier requests and quote log.</p>
    <Field name="project_name" label="Project name" required placeholder="e.g. Northshore School Modernization" />
    <Field name="project_location" label="Project service location" placeholder="City, state / region, country" hint="Used to match suppliers who serve this project area." />
    <div className="form-grid"><Field name="bid_deadline" label="Bid submission deadline" type="date" defaultValue={dateInputValue(14)} required /><Field name="owner_name" label="Bid owner" required defaultValue={ownerName} /></div>
  </ModalForm>;
}

function BidEditForm({ bid, onSubmit, busy }) {
  return <ModalForm onSubmit={onSubmit} busy={busy} submit="Save project">
    <Field name="project_name" label="Project name" required defaultValue={bid?.project_name || ''} />
    <Field name="project_location" label="Project service location" defaultValue={bid?.project_location || ''} />
    <div className="form-grid">
      <Field name="bid_deadline" label="Bid submission deadline" type="date" defaultValue={String(bid?.bid_deadline || '').slice(0, 10)} required />
      <Field name="owner_name" label="Bid owner" required defaultValue={bid?.owner_name || ''} />
    </div>
  </ModalForm>;
}

function BidDuplicateForm({ bid, ownerName, onSubmit, busy }) {
  return <ModalForm onSubmit={onSubmit} busy={busy} submit="Create project copy">
    <p className="form-intro">Project details and supplier/package assignments will be copied. Quotes, sent status, and follow-up history will not.</p>
    <Field name="project_name" label="New project name" required defaultValue={`${bid?.project_name || ''} - Copy`} />
    <div className="form-grid">
      <Field name="bid_deadline" label="New bid submission deadline" type="date" defaultValue={dateInputValue(14)} required />
      <Field name="owner_name" label="Bid owner" required defaultValue={ownerName || bid?.owner_name || ''} />
    </div>
  </ModalForm>;
}

function BidLocationForm({ bid, onSubmit, busy }) {
  return <ModalForm onSubmit={onSubmit} busy={busy} submit="Save project location">
    <p className="form-intro">The project location is used to find discoverable suppliers that serve this area.</p>
    <Field name="project_location" label="City, state / region, country" defaultValue={bid?.project_location || ''} placeholder="e.g. Portland, Oregon, USA" />
  </ModalForm>;
}

function RequestForm({ bid, bufferDays, onSubmit, busy, ownerName }) {
  const suggestedDate = bid ? new Date(`${bid.bid_deadline}T12:00:00`) : new Date();
  if (bid) suggestedDate.setDate(suggestedDate.getDate() - bufferDays);
  return <ModalForm onSubmit={(values) => onSubmit({ ...values, bid_id: bid?.id, critical: values.critical === 'on', sent: values.sent === 'on' })} busy={busy} submit="Add to quote log">
    <p className="form-intro">Each supplier/package combination gets its own owner, response deadline and follow-up history.</p>
    {!bid && <div className="form-error">Create or select a bid before adding a supplier.</div>}
    <div className="form-grid"><Field name="package_name" label="Package / scope" required placeholder="e.g. HVAC equipment" /><Field name="supplier_name" label="Supplier company" required placeholder="Supplier name" /></div>
    <div className="form-grid"><Field name="contact_name" label="Contact name" placeholder="Optional" /><Field name="email" label="Supplier email" type="email" placeholder="quotes@supplier.com" /></div>
    <Field name="phone" label="Supplier phone" type="tel" placeholder="Optional" />
    <Field name="scope_description" label="Scope details for supplier"><textarea name="scope_description" rows="3" maxLength="20000" placeholder="Describe the requested work, materials, quantities, inclusions and response requirements." /></Field>
    <div className="form-grid"><Field name="specification_reference" label="Specification / drawing reference" placeholder="e.g. M-401, Section 23 05 00" /><Field name="quantity" label="Quantity" type="number" min="0" step="0.001" placeholder="Optional" /></div>
    <div className="form-grid"><Field name="unit_of_measure" label="Unit of measure" placeholder="e.g. each, LF, lot" /><Field name="delivery_location" label="Delivery location" placeholder="Jobsite or receiving address" /></div>
    <Field name="supplier_instructions" label="Tax, freight & installation instructions"><textarea name="supplier_instructions" rows="2" maxLength="20000" placeholder="Clarify tax, freight, installation, delivery or quote-format expectations." /></Field>
    <div className="form-grid"><Field name="owner_name" label="Internal owner" required defaultValue={ownerName} /><Field name="requested_due_date" label="Quote requested by" type="date" defaultValue={suggestedDate.toISOString().slice(0, 10)} hint={`Suggested ${bufferDays}-day buffer before bid submission`} required /></div>
    <label className="check-field"><input type="checkbox" name="critical" /><span>Critical package <small>Flag as a bid-readiness risk if the quote is missing.</small></span></label>
    <label className="check-field"><input type="checkbox" name="sent" /><span>RFQ already sent <small>Record the request as SENT rather than NOT SENT.</small></span></label>
  </ModalForm>;
}

function RfqForm({ bid, bufferDays, suppliers, supplierProfiles, onSubmit, busy, ownerName }) {
  const [itemIds, setItemIds] = useState([1]);
  const [nextItemId, setNextItemId] = useState(2);
  const [selectionMode, setSelectionMode] = useState('MANUAL');
  const [matches, setMatches] = useState(null);
  const [matchError, setMatchError] = useState('');
  const [matching, setMatching] = useState(false);
  const suggestedDate = bid ? new Date(`${bid.bid_deadline}T12:00:00`) : new Date();
  if (bid) suggestedDate.setDate(suggestedDate.getDate() - bufferDays);
  const linkedProfileIds = new Set(suppliers.map((supplier) => Number(supplier.supplier_profile_id)).filter(Boolean));
  const availableProfiles = supplierProfiles.filter((profile) => !linkedProfileIds.has(Number(profile.id)));
  function collectItems(values) {
    return itemIds.map((id) => ({
      package_name: values[`item_${id}_package_name`],
      scope_description: values[`item_${id}_scope_description`],
      specification_reference: values[`item_${id}_specification_reference`],
      quantity: values[`item_${id}_quantity`],
      unit_of_measure: values[`item_${id}_unit_of_measure`],
      delivery_location: values[`item_${id}_delivery_location`],
      supplier_instructions: values[`item_${id}_supplier_instructions`],
      not_applicable: {
        scope_description: values[`item_${id}_scope_na_reason`],
        specification_reference: values[`item_${id}_specification_na_reason`],
        quantity_and_unit: values[`item_${id}_quantity_na_reason`],
        delivery_location: values[`item_${id}_delivery_na_reason`],
        supplier_instructions: values[`item_${id}_instructions_na_reason`]
      },
      critical: values[`item_${id}_critical`] === 'on'
    }));
  }
  async function preview(form) {
    const values = Object.fromEntries(new FormData(form).entries());
    setMatching(true);
    setMatchError('');
    try {
      const result = await api('/suppliers/match', {
        method: 'POST',
        body: { bid_id: bid?.id, items: collectItems(values) }
      });
      setMatches(result.suppliers);
      if (!result.suppliers.length) setMatchError('No matching suppliers yet. Check item descriptions and the project service location.');
    } catch (error) {
      setMatches(null);
      setMatchError(error.message);
    } finally {
      setMatching(false);
    }
  }
  return <ModalForm
    onSubmit={async (values, form) => {
      const items = collectItems(values);
      const supplier_refs = [...form.querySelectorAll('input[name="supplier_refs"]:checked')].map((input) => input.value);
      if (selectionMode === 'MATCHING') {
        const result = await api('/suppliers/match', { method: 'POST', body: { bid_id: bid?.id, items } });
        setMatches(result.suppliers);
        if (!result.suppliers.length) throw new Error('No matching suppliers yet. Check item descriptions and the project service location.');
      }
      return onSubmit({
        bid_id: bid?.id,
        ...values,
        selection_mode: selectionMode,
        supplier_refs: selectionMode === 'MANUAL' ? supplier_refs : undefined,
        items
      });
    }}
    busy={busy}
    submit="Send RFQ"
  >
    <p className="form-intro">Create one project RFQ with multiple line items and distribute it to several suppliers. Each supplier receives one email listing the full scope and gets a private portal link. Supply every checklist detail or explain why it does not apply.</p>
    {!bid && <div className="form-error">Create or select a project before sending an RFQ.</div>}
    {!bid?.project_location && <div className="form-error">Set a project service location before using automatic supplier matching.</div>}
    <Field name="selection_mode" label="Supplier selection">
      <select name="selection_mode" value={selectionMode} onChange={(event) => {
        setSelectionMode(event.target.value);
        setMatches(null);
        setMatchError('');
      }}>
        <option value="MANUAL">Manually select suppliers</option>
        <option value="MATCHING">Send to all matching suppliers</option>
      </select>
    </Field>
    {selectionMode === 'MANUAL' ? <fieldset className="supplier-choice-list">
      <legend>Choose suppliers <i>*</i></legend>
      {suppliers.map((supplier) => <label key={`local-${supplier.id}`} className="check-field">
        <input type="checkbox" name="supplier_refs" value={`local:${supplier.id}`} disabled={!supplier.email} />
        <span>{supplier.company_name}<small>{supplier.email || 'Add an email address before sending.'}</small></span>
      </label>)}
      {availableProfiles.map((profile) => <label key={`profile-${profile.id}`} className="check-field">
        <input type="checkbox" name="supplier_refs" value={`profile:${profile.id}`} disabled={!profile.email} />
        <span>{profile.company_name}<small>{profile.email} · Marketplace supplier</small></span>
      </label>)}
      {!suppliers.length && !availableProfiles.length && <p className="form-intro">No suppliers are available yet. Add suppliers from “Log one response” or invite a supplier.</p>}
    </fieldset> : <div className="supplier-match-panel">
      <div><strong>Match by catalog and service area</strong><span>Project location: {bid?.project_location || 'Not set'}</span></div>
      <button type="button" className="button button-outline" disabled={!bid?.project_location || matching} onClick={(event) => preview(event.currentTarget.form)}>{matching ? 'Finding suppliers…' : 'Preview matches'}</button>
      {matches && <ul>{matches.map((supplier) => <li key={supplier.profile_id}><strong>{supplier.company_name}</strong><span>{supplier.matched_item_count} matching RFQ item{supplier.matched_item_count === 1 ? '' : 's'}</span></li>)}</ul>}
      {matchError && <p className="form-error" role="alert">{matchError}</p>}
    </div>}
    <div className="form-grid"><Field name="owner_name" label="Internal owner" required defaultValue={ownerName} /><Field name="requested_due_date" label="Quote requested by" type="date" defaultValue={suggestedDate.toISOString().slice(0, 10)} hint={`Suggested ${bufferDays}-day buffer before bid submission`} required /></div>
    <div className="rfq-items-heading"><div><h3>RFQ line items</h3><p>Each item is quoted separately in the supplier portal.</p></div><button type="button" className="button button-outline" onClick={() => { setItemIds([...itemIds, nextItemId]); setNextItemId(nextItemId + 1); }}><Glyph name="plus" size={15} />Add item</button></div>
    <div className="rfq-items-list">{itemIds.map((id, index) => <section className="rfq-item-form" key={id}>
      <div className="rfq-item-title"><strong>Item {index + 1}</strong>{itemIds.length > 1 && <button type="button" className="text-button" onClick={() => setItemIds(itemIds.filter((itemId) => itemId !== id))}>Remove</button>}</div>
      <div className="form-grid"><Field name={`item_${id}_package_name`} label="Item / package name" required placeholder="e.g. HVAC equipment" /><Field name={`item_${id}_specification_reference`} label="Specification / drawing reference" placeholder="e.g. M-401, Section 23 05 00" /></div>
      <div className="form-grid"><Field name={`item_${id}_quantity`} label="Quantity" type="number" min="0" step="0.001" placeholder="Optional" /><Field name={`item_${id}_unit_of_measure`} label="Unit of measure" placeholder="e.g. each, LF, lot" /></div>
      <Field name={`item_${id}_scope_description`} label="Scope details"><textarea name={`item_${id}_scope_description`} rows="2" maxLength="20000" placeholder="Describe the requested work, materials and inclusions." /></Field>
      <Field name={`item_${id}_scope_na_reason`} label="Scope N/A reason" placeholder="Explain why scope details do not apply, if blank" />
      <Field name={`item_${id}_specification_na_reason`} label="Specification N/A reason" placeholder="Explain why no reference applies, if blank" />
      <Field name={`item_${id}_quantity_na_reason`} label="Quantity / unit N/A reason" placeholder="Explain why quantity or unit does not apply, if either is blank" />
      <div className="form-grid"><Field name={`item_${id}_delivery_location`} label="Delivery location" placeholder="Jobsite or receiving address" /><Field name={`item_${id}_supplier_instructions`} label="Supplier instructions" placeholder="Tax, freight, installation, quote format" /></div>
      <div className="form-grid"><Field name={`item_${id}_delivery_na_reason`} label="Delivery N/A reason" placeholder="Explain why delivery does not apply, if blank" /><Field name={`item_${id}_instructions_na_reason`} label="Commercial instructions N/A reason" placeholder="Explain why commercial instructions do not apply, if blank" /></div>
      <label className="check-field"><input type="checkbox" name={`item_${id}_critical`} /><span>Critical item <small>Flag as a bid-readiness risk if the quote is missing.</small></span></label>
    </section>)}</div>
  </ModalForm>;
}

function ActivityForm({ request, onSubmit, busy }) {
  return <ModalForm onSubmit={onSubmit} busy={busy} submit="Save follow-up">
    <p className="form-intro">A verbal promise stays outstanding until a written quotation is recorded.</p>
    <div className="form-grid"><Field name="type" label="Contact type" required><select name="type" defaultValue="CALL"><option value="CALL">Phone call</option><option value="EMAIL">Email</option><option value="NOTE">Internal note</option><option value="MEETING">Meeting</option><option value="ESCALATION">Escalation</option></select></Field><Field name="outcome" label="Outcome"><select name="outcome" defaultValue="No answer"><option>No answer</option><option>Spoke — quote pending</option><option>Supplier committed</option><option>Quote received</option><option>Left voicemail</option><option>Escalated to manager</option></select></Field></div>
    <Field name="notes" label="Call notes / outcome" required placeholder="Who did you speak with? What was agreed?" />
    <div className="form-grid"><Field name="promised_date" label="Supplier promised date" type="date" /><Field name="next_action_date" label="Next follow-up due" type="date" /></div>
    <Field name="next_action" label="Next action" placeholder="e.g. Call supplier if quote is not received" />
  </ModalForm>;
}

function OwnerForm({ request, onSubmit, busy }) {
  return <ModalForm onSubmit={onSubmit} busy={busy} submit="Reassign owner">
    <p className="form-intro">The reassignment is recorded in this supplier response’s activity history.</p>
    <Field name="owner_name" label="New internal owner" required defaultValue={request.owner_name} />
  </ModalForm>;
}

function ActivityHistory({ request, activities, attachments }) {
  const history = activities.filter((activity) => activity.quote_request_id === request.id);
  const files = attachments.filter((attachment) => attachment.quote_request_id === request.id);
  return <div className="activity-history">
    {files.length > 0 && <div className="history-files"><strong>ATTACHED DOCUMENTS</strong>{files.map((file) => <a key={file.id} href={`${API_URL}/attachments/${file.id}/download`} target="_blank" rel="noreferrer"><Glyph name="file" size={15} />{file.original_name}<span>{Math.ceil(file.size_bytes / 1024)} KB</span></a>)}</div>}
    {history.length ? history.map((activity) => <article key={activity.id} className="history-entry">
      <span className="history-dot" />
      <div><div className="history-line"><strong>{activity.type.replaceAll('_', ' ')}</strong><time>{new Date(activity.created_at).toLocaleString()}</time></div>
        <p>{activity.notes || activity.outcome || 'Activity recorded.'}</p>
        <small>{activity.actor_name}{activity.outcome ? ` · ${activity.outcome}` : ''}{activity.promised_date ? ` · promised ${prettyDate(activity.promised_date)}` : ''}{activity.manager_review_flagged ? ' · flagged for manager review' : ''}</small>
      </div>
    </article>) : <EmptyState title="No activity recorded yet" copy="Call, email, quote and owner-change events will appear here." />}
  </div>;
}

function QuoteForm({ request, onSubmit, busy }) {
  return <ModalForm onSubmit={(values) => onSubmit({ ...values, amount: Number(values.amount), taxes: Number(values.taxes || 0), freight: Number(values.freight || 0), installation: Number(values.installation || 0) })} busy={busy} submit="Save quotation">
    <p className="form-intro">Only a documented supplier quotation counts as RECEIVED. Promises remain outstanding.</p>
    <div className="form-grid"><Field name="amount" label="Quoted amount" type="number" min="0" step="0.01" required placeholder="0.00" /><Field name="currency" label="Currency" defaultValue="USD" required /></div>
    <div className="form-grid"><Field name="taxes" label="Tax" type="number" min="0" step="0.01" defaultValue="0" /><Field name="freight" label="Freight" type="number" min="0" step="0.01" defaultValue="0" /></div>
    <div className="form-grid"><Field name="installation" label="Installation" type="number" min="0" step="0.01" defaultValue="0" /><Field name="received_at" label="Quote received date" type="date" defaultValue={dateInputValue()} /></div>
    <Field name="exclusions" label="Exclusions / scope notes" placeholder="What's excluded from this price?" />
    <div className="form-grid"><Field name="delivery_terms" label="Delivery terms" placeholder="e.g. FOB destination" /><Field name="source" label="Source" defaultValue="Email / phone" /></div>
  </ModalForm>;
}

function PlugForm({ request, onSubmit, busy }) {
  return <ModalForm onSubmit={(values) => onSubmit({ ...values, amount: Number(values.amount) })} busy={busy} submit="Save documented plug">
    <div className="warning-note"><Glyph name="warning" size={17} />A plug is a placeholder — it will never be shown as a supplier-confirmed quote.</div>
    <div className="form-grid"><Field name="amount" label="Allowance amount" type="number" min="0" step="0.01" required /><Field name="risk_level" label="Risk level" required><select name="risk_level" defaultValue="MEDIUM"><option>LOW</option><option>MEDIUM</option><option>HIGH</option><option>CRITICAL</option></select></Field></div>
    <Field name="estimate_line" label="Named estimate line" required placeholder="e.g. HVAC controls allowance" />
    <Field name="assumption" label="Pricing assumption" required placeholder="Describe the basis, scope and exclusions." />
    <Field name="source" label="Pricing source / basis" required placeholder="e.g. Prior bid, budget quote, published index" />
  </ModalForm>;
}

function AttachmentForm({ request, onSubmit, busy }) {
  return <ModalForm onSubmit={(_values, form) => {
    const formData = new FormData(form);
    if (!formData.get('file')?.size) throw new Error('Choose a supplier quote document to attach.');
    return onSubmit(formData);
  }} busy={busy} submit="Upload document">
    <p className="form-intro">Attach supplier pricing or RFQ documents. The invited supplier can access files on its own request. Maximum 10 MB.</p>
    <Field name="file" label="Supplier quote / RFQ document" type="file" required />
  </ModalForm>;
}

function RequestTable({ requests, plugs, onStatus, onAction, permissions }) {
  if (!requests.length) return <EmptyState title="No responses match these filters" copy="Adjust your search or add another supplier request." />;
  return <div className="table-scroll"><table className="request-table"><thead><tr><th>SUPPLIER / PACKAGE</th><th>STATUS</th><th>QUOTE DUE</th><th>OWNER</th><th>LAST CONTACT</th><th>NEXT ACTION</th><th>ACTIONS</th></tr></thead><tbody>
    {requests.map((request) => {
      const overdue = !['RECEIVED', 'DECLINED'].includes(request.status) && request.requested_due_date < dateInputValue();
      const activePlug = plugs.find((plug) => plug.quote_request_id === request.id && plug.status === 'ACTIVE');
      return <tr key={request.id} className={request.critical && !['RECEIVED', 'DECLINED'].includes(request.status) ? 'critical-row' : ''}>
        <td><div className="supplier-cell"><div className="supplier-avatar">{request.company_name?.slice(0, 1)}</div><span><strong>{request.company_name}{request.critical && <i className="critical-mark" title="Critical package">!</i>}</strong><small>{request.package_name}</small>{activePlug && <small className="plug-chip" title={`${activePlug.assumption} · ${activePlug.source}`}>PLUG · {activePlug.estimate_line} · {formatCurrency(activePlug.amount)} · {activePlug.risk_level}</small>}</span></div></td>
        <td><span className={`status-pill status-${request.status.toLowerCase()}`}><i />{STATUS_LABELS[request.status]}{request.status === 'PROMISED' && ' · not received'}</span></td>
        <td><span className={overdue ? 'due-date overdue-date' : 'due-date'}>{prettyDate(request.requested_due_date)}</span>{overdue && <small className="overdue-label">OVERDUE</small>}</td>
        <td><span className="owner-cell"><i>{request.owner_name.split(' ').map((name) => name[0]).slice(0, 2).join('')}</i>{request.owner_name}</span></td>
        <td><span className="last-touch">{request.last_activity_at ? prettyDate(request.last_activity_at) : 'No activity'}<small>{request.last_activity || 'No follow-up logged'}</small></span></td>
        <td><span className="next-action">{request.next_action || (request.status === 'RECEIVED' ? 'Quote on file' : 'Follow up with supplier')}<small>{request.next_action_date ? `Due ${prettyDate(request.next_action_date)}` : request.supplier_promised_date ? `Promised ${prettyDate(request.supplier_promised_date)}` : ''}</small></span></td>
        <td><div className="row-actions">
          {permissions.canRecordQuotes && request.status !== 'RECEIVED' && <button className="action-button action-quote" onClick={() => onAction('quote', request)} title="Record a supplier quote" aria-label={`Record quote from ${request.company_name}`}>Quote</button>}
          {permissions.canFollowUp && <button className="action-button" onClick={() => onAction('activity', request)} title="Log call, email or escalation" aria-label={`Log follow-up for ${request.company_name}`}><Glyph name="phone" size={15} /></button>}
          {permissions.canFollowUp && <button className="action-button" onClick={() => onAction('owner', request)} title="Reassign owner" aria-label={`Reassign ${request.company_name}`}>Assign</button>}
          <button className="action-button" onClick={() => onAction('history', request)} title="View activity history" aria-label={`View history for ${request.company_name}`}>History</button>
          {permissions.canAddPlugs && <button className="action-button" onClick={() => onAction('plug', request)} title="Add documented plug" aria-label={`Add plug for ${request.company_name}`}>Plug</button>}
          {permissions.canRecordQuotes && <button className="action-button" onClick={() => onAction('attachment', request)} title="Upload document" aria-label={`Attach document for ${request.company_name}`}><Glyph name="upload" size={15} /></button>}
          {permissions.canFollowUp && <select className="status-select" aria-label={`Change status for ${request.company_name}`} value={request.status} onChange={(event) => onStatus(request, event.target.value)} disabled={request.status === 'RECEIVED'}>{Object.entries(STATUS_LABELS).filter(([status]) => status !== 'RECEIVED' || request.status === 'RECEIVED').map(([status, label]) => <option key={status} value={status}>{label}</option>)}</select>}
        </div></td>
      </tr>;
    })}
  </tbody></table></div>;
}

function ComparisonTable({ workspace, canApprove, onApproval }) {
  if (!workspace?.requests?.length) return <div className="task-card"><EmptyState title="No supplier quotes to compare" copy="Add a supplier request and record their quotation to start a comparison." /></div>;
  const packages = [...new Set(workspace.requests.map((request) => request.package_name))];
  return <div className="comparison-list">{packages.map((packageName) => {
    const records = workspace.requests.filter((request) => request.package_name === packageName);
    return <article className="comparison-card" key={packageName}><div className="comparison-heading"><span className="package-mark">P</span><div><strong>{packageName}</strong><small>{records.length} supplier responses</small></div><span className="comparison-gap">{records.filter((record) => !['RECEIVED', 'DECLINED'].includes(record.status)).length} missing</span></div><div className="comparison-table-scroll"><table><thead><tr><th>SUPPLIER</th><th>PRICE</th><th>TAX / FREIGHT / INSTALL</th><th>DELIVERY</th><th>EXCLUSIONS</th><th>RESPONSE / APPROVAL</th></tr></thead><tbody>{records.map((record) => {
      const quotes = workspace.quotes.filter((quote) => quote.quote_request_id === record.id);
      const quote = quotes[0];
      const plug = workspace.plugs.find((item) => item.quote_request_id === record.id && item.status === 'ACTIVE');
      return <tr key={record.id}><td><strong>{record.company_name}</strong><small>{record.owner_name}</small></td><td>{quote ? <strong>{formatCurrency(quote.amount, quote.currency)}</strong> : plug ? <span className="plug-price">PLUG · {formatCurrency(plug.amount)}<small>{plug.risk_level} risk · not a supplier quote</small></span> : <span className="missing-quote">No quote yet</span>}</td><td>{quote ? `${formatCurrency(quote.taxes, quote.currency)} / ${formatCurrency(quote.freight, quote.currency)} / ${formatCurrency(quote.installation, quote.currency)}` : '—'}</td><td>{quote?.delivery_terms || '—'}</td><td>{quote?.exclusions || '—'}</td><td><span className={`status-pill status-${record.status.toLowerCase()}`}><i />{STATUS_LABELS[record.status]}</span>{quote && <small className={`approval-state approval-${quote.approval_status?.toLowerCase()}`}>{quote.approval_status || 'PENDING'} approval</small>}{quote?.approval_note && <small>{quote.approval_note}</small>}{quote?.is_late && <small className="late-flag">Received late</small>}{canApprove && quote?.approval_status === 'PENDING' && <div className="approval-actions"><button className="button button-outline" onClick={() => onApproval(quote, 'REJECTED')}>Reject</button><button className="button button-dark" onClick={() => onApproval(quote, 'APPROVED')}>Approve</button></div>}</td></tr>;
    })}</tbody></table></div></article>;
  })}</div>;
}

function ApprovedReport({ report }) {
  return <div className="task-card approved-report">
    <div className="report-project"><span>PROJECT</span><strong>{report.bid.project_name}</strong><small>{report.bid.bid_number} · {report.package_count} approved item{report.package_count === 1 ? '' : 's'}</small></div>
    <div className="table-scroll"><table><thead><tr><th>PACKAGE</th><th>SUPPLIER</th><th>APPROVED TOTAL</th><th>DELIVERY</th><th>APPROVED BY</th></tr></thead><tbody>{report.items.map((item) => {
      const total = Number(item.amount) + Number(item.taxes) + Number(item.freight) + Number(item.installation);
      return <tr key={item.quote_id}><td><strong>{item.package_name}</strong><small>{item.specification_reference || 'No reference'}</small></td><td>{item.supplier_name}</td><td><strong>{formatCurrency(total, item.currency)}</strong><small>Base {formatCurrency(item.amount, item.currency)} · tax {formatCurrency(item.taxes, item.currency)} · freight {formatCurrency(item.freight, item.currency)} · install {formatCurrency(item.installation, item.currency)}</small></td><td>{item.delivery_terms || '—'}</td><td>{item.approved_by || '—'}<small>{prettyDate(item.reviewed_at)}</small></td></tr>;
    })}</tbody></table></div>
  </div>;
}

function ImportPanel({ bid, onImport }) {
  const [rows, setRows] = useState([]);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function handleFile(event) {
    const file = event.target.files?.[0];
    setError('');
    setPreview(null);
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setError('Export your Excel workbook as CSV first. This local build previews UTF-8 CSV files.');
      return;
    }
    const text = await file.text();
    const [headerLine, ...lines] = text.split(/\r?\n/).filter(Boolean);
    const headers = parseCsvLine(headerLine).map((header) => header.trim().replace(/^\uFEFF/, '').toLowerCase());
    const required = ['package_name', 'supplier_name', 'owner_name', 'requested_due_date'];
    const missing = required.filter((header) => !headers.includes(header));
    if (missing.length) {
      setError(`Missing required columns: ${missing.join(', ')}.`);
      return;
    }
    const parsed = lines.map((line) => Object.fromEntries(parseCsvLine(line).map((value, index) => [headers[index], value.trim()])));
    setRows(parsed);
    try {
      setBusy(true);
      const result = await api('/import/preview', { method: 'POST', body: { bid_id: bid?.id, rows: parsed } });
      setPreview(result);
    } catch (previewError) {
      setError(previewError.message);
    } finally {
      setBusy(false);
    }
  }
  async function importValid() {
    if (!preview) return;
    setBusy(true);
    try {
      const result = await onImport(preview.rows.filter((row) => !row.errors.length).map((row) => row.input));
      setPreview(null);
      setRows([]);
      setError(`Imported ${result.imported_count} supplier response${result.imported_count === 1 ? '' : 's'}.`);
    } catch (importError) {
      setError(importError.message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="import-card"><div className="import-icon"><Glyph name="upload" size={21} /></div><h2>Preview your existing quote log</h2><p>Export an Excel sheet as CSV. Match the template columns below to review validation errors and duplicate rows before import.</p><div className="csv-template"><code>package_name,supplier_name,owner_name,requested_due_date,critical</code><span>Example: <code>HVAC equipment,Northstar Supply,Alex Morgan,2026-12-10,true</code></span></div><label className="button button-dark upload-picker"><Glyph name="upload" size={16} />{busy ? 'Checking file…' : 'Choose CSV file'}<input type="file" accept=".csv,text/csv" onChange={handleFile} disabled={busy || !bid} /></label>{error && <div className={error.startsWith('Imported') ? 'success-note' : 'form-error'} role="status">{error}</div>}
    {preview && <div className="import-preview"><div className="preview-summary"><strong>Import preview</strong><span>{preview.rows.length} rows · {preview.valid_count} ready · {preview.duplicate_count} duplicates · {preview.invalid_count} invalid</span></div><div className="table-scroll"><table className="preview-table"><thead><tr><th>PACKAGE</th><th>SUPPLIER</th><th>OWNER</th><th>QUOTE DUE</th><th>RESULT</th></tr></thead><tbody>{preview.rows.slice(0, 20).map((row, index) => <tr key={index}><td>{row.input.package_name}</td><td>{row.input.supplier_name}</td><td>{row.input.owner_name}</td><td>{row.input.requested_due_date}</td><td>{row.errors.length ? <span className="preview-error">{row.errors.join(' ')}</span> : <span className="preview-ok">Ready to import</span>}</td></tr>)}</tbody></table></div><button className="button button-dark" onClick={importValid} disabled={!preview.valid_count || busy}>Import {preview.valid_count} valid rows</button></div>}
    <div className="import-note"><strong>Duplicate detection</strong><span>Existing bid + package + supplier combinations are flagged and skipped. Your original data is never overwritten.</span></div>
  </div>;
}

function parseCsvLine(line = '') {
  const fields = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"' && quoted && line[index + 1] === '"') {
      value += '"';
      index += 1;
    } else if (character === '"') quoted = !quoted;
    else if (character === ',' && !quoted) {
      fields.push(value);
      value = '';
    } else value += character;
  }
  fields.push(value);
  return fields;
}

function EmptyState({ title, copy }) {
  return <div className="empty-state"><div className="empty-icon"><Glyph name="file" size={19} /></div><strong>{title}</strong><span>{copy}</span></div>;
}

export default App;
