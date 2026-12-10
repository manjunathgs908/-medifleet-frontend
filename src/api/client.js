// src/api/client.js
import axios from 'axios';
import toast from 'react-hot-toast';

const api = axios.create({
 baseURL: 'https://api.savelife.health/api',
  headers: { 'Content-Type': 'application/json' },
});

// ── Request interceptor: attach current access token ─────────
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('accessToken');
  if (token) config.headers['Authorization'] = `Bearer ${token}`;
  return config;
});

// ── Response interceptor: auto-refresh on 401 ────────────────
let isRefreshing   = false;
let refreshQueue   = [];

api.interceptors.response.use(
  (res) => res,
  async (err) => {
    const original = err.config;

    // Token expired — try refresh
    if (err.response?.status === 401 && !original._retry) {
      original._retry = true;

      if (isRefreshing) {
        // Queue request until refresh resolves
        return new Promise((resolve, reject) => {
          refreshQueue.push({ resolve, reject });
        }).then(token => {
          original.headers['Authorization'] = `Bearer ${token}`;
          return api(original);
        });
      }

      isRefreshing = true;
      try {
        const refreshToken = localStorage.getItem('refreshToken');
        if (!refreshToken) throw new Error('No refresh token');

        const { data } = await axios.post('https://api.savelife.health/api/auth/refresh', { refreshToken });
        const newToken = data.accessToken;

        localStorage.setItem('accessToken', newToken);
        api.defaults.headers.common['Authorization'] = `Bearer ${newToken}`;

        refreshQueue.forEach(q => q.resolve(newToken));
        refreshQueue = [];
        isRefreshing = false;

        original.headers['Authorization'] = `Bearer ${newToken}`;
        return api(original);
      } catch (refreshErr) {
        refreshQueue.forEach(q => q.reject(refreshErr));
        refreshQueue = [];
        isRefreshing = false;

        // Force logout
        localStorage.clear();
        window.location.href = '/login';
        return Promise.reject(refreshErr);
      }
    }

    // Show error toast for non-401 errors (skip network errors). A request
    // sent with { skipErrorToast: true } shows its own inline message instead.
    const msg = err.response?.data?.message || err.message;
    if (err.response && err.response.status !== 401 && !original?.skipErrorToast) {
      toast.error(msg, { duration: 4000 });
    }

    return Promise.reject(err);
  }
);

export default api;

// ── Typed API helpers used across pages ──────────────────────

// Auth
export const authApi = {
  getUsers  : (params) => api.get('/auth/users', { params }),
  updateUser: (id, data) => api.put(`/auth/users/${id}`, data),
  // Deactivation has its own route. PUT /auth/users/:id takes an explicit
  // field allowlist and isActive is deliberately not on it.
  deactivateUser: (id) => api.put(`/auth/users/${id}/deactivate`),
  // The Staff page's Activate / Deactivate toggle (drivers and telecallers).
  // Checks the old route doesn't: refuses a driver on duty (409
  // DRIVER_ON_DUTY), the owner's own account and owner logins. The page
  // shows the backend's message itself, so no interceptor toast.
  setUserStatus: (id, isActive) => api.patch(`/auth/users/${encodeURIComponent(id)}/status`, { isActive }, { skipErrorToast: true }),
  // Owner sets a telecaller's CRM login password. The response never echoes it.
  setUserPassword: (id, password) => api.put(`/auth/users/${id}/password`, { password }),
  // Moving a driver between partners — its own endpoint because it changes
  // which fleet's roster they are on, which ambulances they can claim, and
  // whether they accrue attendance and payroll at all. Refused by the
  // backend while the driver holds an active duty.
  moveUserToOwner: (id, ownerId) => api.put(`/auth/users/${id}/owner`, { ownerId }),
  register  : (data) => api.post('/auth/register', data),
};

// Trips
export const tripsApi = {
  getAll      : (params) => api.get('/trips', { params }),
  getLive     : ()       => api.get('/trips/live'),
  getById     : (id)     => api.get(`/trips/${id}`),
  create      : (data)   => api.post('/trips', data),
  // Quote without booking. Runs the same verifyRoute + fareCalculator.compute
  // path createTrip runs, so the figure shown to the operator is the figure
  // the trip is created with. Never reimplement slab pricing client-side.
  estimate    : (data)   => api.post('/trips/estimate', data),
  // target: { vehicleId } (legacy) or { ambulanceId } (owner/driver on
  // duty via the mobile app) — backend accepts either.
  assign      : (id, target) => api.put(`/trips/${id}/assign`, target),
  // On-duty ambulances ranked by distance from this trip's pickup. A
  // ranking to help the dispatcher choose — assignment is still a click.
  suggestedAmbulances: (id) => api.get(`/trips/${id}/suggested-ambulances`),
  // On-duty ambulances ranked by distance from this trip's pickup. A
  // ranking to help the dispatcher choose — assignment is still a click.
  suggestedAmbulances: (id) => api.get(`/trips/${id}/suggested-ambulances`),
  complete    : (id, data) => api.put(`/trips/${id}/complete`, data),
  cancel      : (id, reason)   => api.put(`/trips/${id}/cancel`, { reason }),
  // Customer bookings nobody has answered yet — the full-screen ring
  // (components/IncomingBookingAlert). action: 'accepted' | 'dismissed';
  // the first operator's tap wins and stops it ringing everywhere.
  // Polled every few seconds from every page, so a failure is silent here
  // (the next poll retries) instead of a toast every poll.
  incoming    : ()             => api.get('/trips/incoming', { skipErrorToast: true }),
  acknowledge : (id, action)   => api.put(`/trips/${id}/acknowledge`, { action }),
  updateStatus: (id, status)   => api.put(`/trips/${id}/status`, { status }),
};

// AI telecaller PILOT (owner only) — medifleet-backend /api/ai-caller.
// Calls only numbers on the server's AI_CALL_TEST_NUMBERS allowlist.
export const aiCallerApi = {
  status   : ()        => api.get('/ai-caller/status'),
  setToggle: (enabled) => api.put('/ai-caller/toggle', { enabled }),
  call     : (phone)   => api.post('/ai-caller/calls', { phone }),
  calls    : ()        => api.get('/ai-caller/calls', { skipErrorToast: true }),
  get      : (id)      => api.get(`/ai-caller/calls/${id}`, { skipErrorToast: true }),
  // Real SaveLife calls the assistant copies the talking style of.
  styleExamples : ()         => api.get('/ai-caller/style-examples'),
  addStyle      : (body)     => api.post('/ai-caller/style-examples', body),
  updateStyle   : (id, body) => api.put(`/ai-caller/style-examples/${id}`, body),
  removeStyle   : (id)       => api.delete(`/ai-caller/style-examples/${id}`),
  styleCandidates: ()        => api.get('/ai-caller/style-candidates'),
  promptPreview : ()         => api.get('/ai-caller/prompt-preview'),
};

// LIVE CALL CAPTURE — medifleet-backend /api/call-capture. The draft the
// listen-only transcriber fills while a customer call is going; booking it
// is the operator's own POST /trips with callCaptureId.
export const callCaptureApi = {
  byCall: (logId) => api.get(`/call-capture/by-call/${logId}`, { skipErrorToast: true }),
  get   : (id)    => api.get(`/call-capture/${id}`, { skipErrorToast: true }),
};

// Live updates for one draft: the server's text/event-stream, read with
// fetch so the login token goes in the Authorization header (EventSource
// cannot send one). Reconnects (refreshing the token first) until the call
// ends or stop() is called. handlers: onCapture(draft), onPartial({ role,
// itemId, delta }), onEnd(), onError(message).
export function streamCallCapture(id, { onCapture, onPartial, onEnd, onError } = {}) {
  let stopped = false;
  let controller = null;
  let attempts = 0;

  const run = async () => {
    while (!stopped) {
      controller = new AbortController();
      try {
        const res = await fetch(`${api.defaults.baseURL}/call-capture/${id}/events`, {
          headers: { Authorization: `Bearer ${localStorage.getItem('accessToken') || ''}` },
          signal : controller.signal,
        });
        if (res.status === 401) {
          // Let the axios interceptor refresh the token, then try again.
          await callCaptureApi.get(id).catch(() => {});
          if (++attempts > 3) { onError?.('Signed out — reload the page'); return; }
          continue;
        }
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        attempts = 0;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const chunk = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const event = /^event: (.*)$/m.exec(chunk)?.[1];
            const data = /^data: (.*)$/m.exec(chunk)?.[1];
            if (!event) continue; // heartbeat
            const payload = data ? JSON.parse(data) : {};
            if (event === 'capture') onCapture?.(payload);
            else if (event === 'partial') onPartial?.(payload);
            else if (event === 'end') { stopped = true; onEnd?.(); return; }
          }
        }
      } catch (err) {
        if (stopped || err.name === 'AbortError') return;
        if (++attempts > 5) { onError?.('Live updates lost — the form keeps what was captured'); return; }
      }
      // Dropped (Render restart, network): try again shortly.
      await new Promise((r) => setTimeout(r, 1500));
    }
  };
  run();
  return () => { stopped = true; controller?.abort(); };
}

// Open / Dismiss on the incoming alert for a WhatsApp lead (type 'wa_lead')
// or WhatsApp conversation ('wa_chat'); bookings use tripsApi.acknowledge.
export const alertsApi = {
  acknowledge: (type, id, action) => api.put(`/alerts/${type}/${id}/acknowledge`, { action }),
};

// Background "New booking" Web Push (src/lib/bookingPush.js). Errors are
// handled there, quietly — push is an extra, never in the operator's way.
export const pushApi = {
  publicKey  : ()             => api.get('/push/public-key', { skipErrorToast: true }),
  subscribe  : (subscription) => api.post('/push/subscribe', { subscription }, { skipErrorToast: true }),
  unsubscribe: (endpoint)     => api.post('/push/unsubscribe', { endpoint }, { skipErrorToast: true }),
};

// Pricing — the MongoDB `pricing` collection is the single source of truth
// for which services are bookable at all. The CRM's service dropdown is
// built from this, never from a hard-coded list, so a service added in the
// DB shows up in dispatch without a frontend release.
export const pricingApi = {
  getAll: () => api.get('/pricing'),
};

// "Quote & Confirm" booking links (medifleet-backend routes/quotes.js).
// create/getAll are the dispatch desk's (owner). The *Public calls are the
// customer's page at /q/:token — no login, keyed only by the link's token,
// and priced/booked server-side by the same code as estimate and create.
export const quotesApi = {
  create        : (data)         => api.post('/quotes', data),
  // Polled with the live board, and silent like it on failure.
  getAll        : ()             => api.get('/quotes', { skipErrorToast: true }),
  getPublic     : (token)        => api.get(`/quotes/public/${encodeURIComponent(token)}`, { skipErrorToast: true }),
  estimatePublic: (token, data)  => api.post(`/quotes/public/${encodeURIComponent(token)}/estimate`, data, { skipErrorToast: true }),
  confirmPublic : (token, data)  => api.post(`/quotes/public/${encodeURIComponent(token)}/confirm`, data, { skipErrorToast: true }),
};

// Masked, recorded calling through Plivo (medifleet-backend routes/calls.js).
// The CRM never has a customer's number to send: it names the customer by
// what it does have — { tripId } | { leadId } | { quoteId } |
// { whatsappLeadId } | { callLogId } | { customerRef }. Plivo rings the
// signed-in user's own phone, then connects them to the customer; both
// sides see only the company number.
// This device's in-app calling identity (set by lib/inAppPhone.js): each
// device has its own Plivo endpoint, keyed by X-Device-Key.
let inAppDevice = {};
export const setInAppDevice = (d) => { inAppDevice = d || {}; };
const deviceHeaders = () => (inAppDevice.key
  ? { 'X-Device-Key': inAppDevice.key, 'X-Device-Label': inAppDevice.label || '' }
  : {});

// Missed-call callback queue (owner + telecaller). Every change sends the
// task's `rev`; a 409 means someone else changed it first and carries the
// current task. Calling back goes through callsApi.clickToCall({ callbackTaskId })
// and never resolves a task.
export const callbacksApi = {
  list        : (state)  => api.get('/callbacks', { params: { state } }),
  // Open tasks, most urgent first, filtered then paged on the server, with
  // totals for the whole queue: { page, limit, assignee: all|me|unassigned|<id>, due: all|overdue|today|due }.
  page        : (params) => api.get('/callbacks', { params, skipErrorToast: true }),
  summary     : ()       => api.get('/callbacks/summary', { skipErrorToast: true }),
  assignees   : ()       => api.get('/callbacks/assignees'),
  assign      : (id, userId, rev)        => api.patch(`/callbacks/${id}/assign`, { userId, rev }),
  schedule    : (id, at, rev)            => api.patch(`/callbacks/${id}/schedule`, { at, rev }),
  resolve     : (id, outcome, note, rev) => api.post(`/callbacks/${id}/resolve`, { outcome, note, rev }),
  notRouted   : ()       => api.get('/callbacks/not-routed'),
  queueNotRouted  : (callId)       => api.post(`/callbacks/not-routed/${callId}/queue`),
  dismissNotRouted: (callId, note) => api.post(`/callbacks/not-routed/${callId}/dismiss`, { note }),
};

export const callsApi = {
  clickToCall: (target)   => api.post('/calls/click-to-call', target),
  logs       : (params)   => api.get('/calls/logs', { params }),
  // Call Logs "All call events": every call, paged with an opaque cursor.
  // { q, period|from,to, staff, direction, outcome, customerRef, cursor, limit }
  history    : (params)   => api.get('/calls/history', { params }),
  // Call Logs "By customer": one row per customer number (same filters).
  customers  : (params)   => api.get('/calls/customers', { params }),
  // { from, to } ISO. Every person for the owner; only yourself otherwise.
  performance: (params)   => api.get('/calls/performance', { params }),
  // The same, polled by the mobile Home (which shows its own error + Retry).
  performanceQuiet: (params) => api.get('/calls/performance', { params, skipErrorToast: true }),
  getDuty    : ()         => api.get('/calls/duty', { skipErrorToast: true }),
  setDuty    : (onDuty)   => api.put('/calls/duty', { onDuty }),
  // Your own call settings: the "call ring number" Plivo rings for you,
  // separate from your login number ('' clears it back to the login one).
  getMe      : ()         => api.get('/calls/me'),
  setMe      : (callPhone) => api.put('/calls/me', { callPhone }),
  // Calls Plivo has live right now (each counts toward its simultaneous-
  // call limit), and hanging up one stuck call by its Plivo id.
  liveCalls  : ()         => api.get('/calls/plivo/live', { skipErrorToast: true }),
  hangupLive : (uuid)     => api.post(`/calls/plivo/live/${encodeURIComponent(uuid)}/hangup`),
  // 'app' (ring inside the CRM) or 'phone' (ring my call ring number).
  setMode    : (callMode) => api.put('/calls/me', { callMode }),
  testRing   : ()         => api.post('/calls/test-ring'),
  // The savelife_welcome WhatsApp template to this call's customer (the
  // backend resolves the number). Shown inline by SendWelcomeButton, so no
  // error toast: { status: 'sent' | 'already_sent_today' | 'in_progress' |
  // 'not_mobile' | 'failed', message?, reason? }.
  sendWelcome: (callLogId) => api.post(`/calls/${encodeURIComponent(callLogId)}/send-welcome`, {}, { skipErrorToast: true }),
  // Which provider is live and the caller ID customers see.
  config     : ()         => api.get('/calls/config', { skipErrorToast: true }),
  // In-app (WebRTC) calling: a receive-only Plivo access token, the
  // "this tab is open and can take calls" check-in, one call's masked
  // details for the ringing screen, and "I answered it".
  // sessionId tags which browser tab / device asked (TEMPORARY diagnostics).
  webrtcToken: (sessionId) => api.get('/calls/webrtc/token', { skipErrorToast: true, headers: { ...deviceHeaders(), ...(sessionId ? { 'X-Client-Session': sessionId } : {}) } }),
  // Which Plivo login to use ('token' | 'password'); for 'password' it
  // carries the user's own endpoint credentials. mode overrides the
  // server's PLIVO_WEBRTC_LOGIN for this browser.
  // reset: true asks the server to set a new endpoint password first (sent
  // once after Plivo rejects a password login).
  webrtcLogin: (mode, sessionId, reset) => api.get('/calls/webrtc/login', {
    params: { ...(mode ? { mode } : {}), ...(reset ? { reset: 1 } : {}) }, skipErrorToast: true,
    headers: { ...deviceHeaders(), ...(sessionId ? { 'X-Client-Session': sessionId } : {}) },
  }),
  // TEMPORARY: Plivo SDK event capture (GET /calls/webrtc/debug reads it).
  debug      : (events)   => api.post('/calls/webrtc/debug', { events }, { skipErrorToast: true }),
  presence   : (online)   => api.post('/calls/webrtc/presence', { online }, { skipErrorToast: true, headers: deviceHeaders() }),
  getCall    : (id)       => api.get(`/calls/${id}`, { skipErrorToast: true }),
  // TEMPORARY: one call's in-app delivery timeline, per device.
  trail      : (id)       => api.get(`/calls/${id}/trail`, { skipErrorToast: true }),
  // TEMPORARY: sessions + this user's devices (online or not).
  debugSessions: ()       => api.get('/calls/webrtc/debug', { params: { limit: 300 }, skipErrorToast: true }),
  answered   : (id)       => api.post(`/calls/${id}/answered`, {}, { skipErrorToast: true }),
  // Live transfer of the incoming call you are on to the other telecallers
  // (English speakers first). The screen shows the server's message.
  transfer   : (id)       => api.post(`/calls/${id}/transfer`, {}, { skipErrorToast: true }),
  // The incoming call you answered on your own phone, while it lasts
  // ({ call: null } when none). Polled by PhoneCallBar.
  myLive     : ()         => api.get('/calls/my-live', { skipErrorToast: true }),
  // The recording, streamed through the backend (which holds the Plivo
  // credentials). Fetched as a blob because an <audio src> cannot send the
  // login token; the Plivo URL itself never reaches the browser.
  // part: the part recorded after that transfer (none: the first part).
  recording  : (id, part) => api.get(`/calls/${id}/recording`, { params: part != null ? { part } : undefined, responseType: 'blob', skipErrorToast: true, timeout: 60000 }),
};

// Google Places / Directions, proxied by the backend so the Maps key stays
// server-side. Same endpoints the SaveLife website booking form uses.
export const placesApi = {
  autocomplete: (input)   => api.get('/places/autocomplete', { params: { input } }),
  details     : (placeid) => api.get('/places/details', { params: { placeid } }),
  reverse     : (lat, lng) => api.get('/places/reverse', { params: { lat, lng } }),
};

// Vehicles
export const vehiclesApi = {
  getAll        : (params) => api.get('/vehicles', { params }),
  getById       : (id)     => api.get(`/vehicles/${id}`),
  create        : (data)   => api.post('/vehicles', data),
  update        : (id, d)  => api.put(`/vehicles/${id}`, d),
  updateDocument: (id, data)     => api.put(`/vehicles/${id}/document`, data),
  addServiceLog : (id, data)     => api.post(`/vehicles/${id}/service-log`, data),
  getServiceLogs: (id)           => api.get(`/vehicles/${id}/service-logs`),
  compliance    : ()             => api.get('/vehicles/compliance-dashboard'),
};

// Ambulances — CRM-admin read of the mobile app's Ambulance/Assignment/
// Shift system, so an owner (or driver) on duty there shows up
// alongside legacy Vehicle records. Read-only from the CRM's side.
export const ambulancesApi = {
  getAdminList: () => api.get('/ambulances/admin'),
};

// Billing
// Payments are receipts: an advance before the trip is billed, a payment
// after. Each submission carries a one-time requestId, so a double click or
// a retry returns the same receipt. Money is received elsewhere (cash, UPI,
// bank) — nothing here collects, refunds or sends anything.
export const billingApi = {
  getBills         : (params) => api.get('/billing/bills', { params }),
  getBill          : (id)     => api.get(`/billing/bills/${id}`),
  recordPayment    : (d)      => api.post('/billing/payments', d, { skipErrorToast: true }),
  getReceipt       : (id)     => api.get(`/billing/payments/${id}`),
  getAdvances      : ()       => api.get('/billing/advances'),
  getProviderIssues: (state)  => api.get('/billing/provider-issues', { params: state ? { state } : {}, skipErrorToast: true }),
  // Owner only: mark an online payment that needed review as resolved —
  // records the decision; creates no receipt and changes no money.
  resolveProviderIssue: (id, outcome, note, rev) => api.patch(`/billing/provider-issues/${id}/resolve`, { outcome, note, rev }, { skipErrorToast: true }),
  // Owner only: record a refund ALREADY paid back by cash/UPI/bank. Sends
  // nothing; no gateway call. Same requestId = same refund.
  recordRefund     : (d)      => api.post('/billing/refunds', d, { skipErrorToast: true }),
  // Owner only: reverse a mistaken staff-recorded receipt (accounting
  // correction — no money is refunded). Same requestId = same reversal.
  reversePayment   : (id, reason, requestId) => api.post(`/billing/payments/${id}/reverse`, { reason, requestId }, { skipErrorToast: true }),
  // Header for customer bills/receipts (business name, GSTIN, address, contact).
  issuer           : ()       => api.get('/billing/issuer', { skipErrorToast: true }),
  // Owner only: completed trips' bills waiting to go to the customer on
  // WhatsApp. view: to_send | sent | dismissed. Send happens once; a bill
  // with warnings needs acknowledgeWarnings: true.
  customerBills    : (view)   => api.get('/billing/customer-bills', { params: { view }, skipErrorToast: true }),
  sendCustomerBill : (id, acknowledgeWarnings = false) => api.post(`/billing/customer-bills/${id}/send`, { acknowledgeWarnings }, { skipErrorToast: true }),
  dismissCustomerBill: (id)   => api.post(`/billing/customer-bills/${id}/dismiss`, {}, { skipErrorToast: true }),
  generateInvoice  : (data)   => api.post('/billing/hospital-invoice/generate', data),
  getInvoices      : (params) => api.get('/billing/hospital-invoices', { params }),
  updateInvoice    : (id, status) => api.put(`/billing/hospital-invoices/${id}/status`, { status }),
  dashboard        : ()       => api.get('/billing/dashboard'),
};

// Finance
export const financeApi = {
  getExpenses : (params) => api.get('/finance/expenses', { params }),
  addExpense  : (data)   => api.post('/finance/expenses', data),
  getIncome   : (params) => api.get('/finance/income', { params }),
  addIncome   : (data)   => api.post('/finance/income', data),
  getLoans    : ()       => api.get('/finance/loans'),
  addLoan     : (data)   => api.post('/finance/loans', data),
  recordEmi   : (id)     => api.put(`/finance/loans/${id}/record-emi`),
  summary     : (params) => api.get('/finance/summary', { params }),
};

// Salary
export const salaryApi = {
  calculate  : (month, year) => api.post(`/salary/calculate/${month}/${year}`),
  getSummary : (month, year) => api.get(`/salary/summary/${month}/${year}`),
  getPayslip : (dId, m, y)   => api.get(`/salary/${dId}/${m}/${y}`),
  approve    : (id)           => api.put(`/salary/${id}/approve`),
  markPaid   : (id, mode)     => api.put(`/salary/${id}/mark-paid`, { paymentMode: mode }),
  deductions : (id, data)     => api.put(`/salary/${id}/deductions`, data),
};

// Attendance
export const attendanceApi = {
  clockIn   : (data) => api.post('/attendance/clock-in', data),
  clockOut  : ()     => api.post('/attendance/clock-out'),
  checklist : (data) => api.post('/attendance/shift-checklist', data),
  getRecords: (dId, params) => api.get(`/attendance/${dId}`, { params }),
};

// Leads
// Assignment, follow-up and status changes send the lead's `rev`; a 409
// means someone else changed it first and carries the current lead. A
// follow-up time without a zone ("2026-11-02T10:30") is India time.
export const leadsApi = {
  getAll   : (params) => api.get('/leads', { params }),
  // One lead (+ customerRef for the customer-history endpoint) — mobile
  // lead details. Shows its own error state, so no toast.
  getOne   : (id)     => api.get(`/leads/${encodeURIComponent(id)}`, { skipErrorToast: true }),
  // Paged list ({ ...filters, page, limit } -> { leads, page: { total, hasMore } }).
  page     : (params) => api.get('/leads', { params, skipErrorToast: true }),
  // A lead added by hand: { patientName, phone, message?, source?, assignToMe?, confirmDuplicate? }.
  // 409 DUPLICATE carries the existing leads (masked) to offer instead.
  create   : (body)   => api.post('/leads', body, { skipErrorToast: true }),
  summary  : ()       => api.get('/leads/summary', { skipErrorToast: true }),
  assignees: ()       => api.get('/leads/assignees'),
  assign   : (id, userId, rev)         => api.patch(`/leads/${id}/assign`, { userId, rev }),
  followUp : (id, at, rev)             => api.patch(`/leads/${id}/follow-up`, { at, rev }),
  setStatus: (id, status, reason, rev) => api.patch(`/leads/${id}/status`, { status, reason, rev }),
  addNote  : (id, text)                => api.post(`/leads/${id}/notes`, { text }),
};

// Hospitals
export const hospitalsApi = {
  getAll : ()     => api.get('/hospitals'),
  create : (data) => api.post('/hospitals', data),
  update : (id,d) => api.put(`/hospitals/${id}`, d),
};

// SOS / emergency alerts — driver-triggered, resolved by CRM ops.
export const sosApi = {
  getAll : ()   => api.get('/sos'),
  resolve: (id) => api.patch(`/sos/${id}/resolve`),
};

// Trip call events — telemetry for the dispatch push -> driver response
// pipeline (medifleet-backend's TripCallEvent, added alongside the
// self-managed Telecom ConnectionService work). type omitted returns
// everything (persisted events + the live NO_RESPONSE snapshot); type:
// 'NO_RESPONSE' alone returns just the live snapshot, cheaply, for the
// nav badge.
export const tripCallEventsApi = {
  getAll: (params) => api.get('/trip-call-events', { params }),
};

// Fixed-posting geofence events (medifleet-backend's GeofenceEvent) —
// warning/recording only, no salary or notification tied to these yet.
export const geofenceEventsApi = {
  getAll: (params) => api.get('/geofence-events', { params }),
};

// Owners — KYC review (Owner model, distinct from the CRM's own User
// staff; these hit /api/owners, gated by protect+authorize('owner') on
// the backend, same role as this CRM session, not the fleet-Owner's own
// app login).
export const ownersApi = {
  getAll : ()          => api.get('/owners'),
  approve: (id)        => api.put(`/owners/${id}/approve`),
  reject : (id, reason) => api.put(`/owners/${id}/reject`, { reason }),
  setPlatformOwner: (id, isPlatformOwner) => api.put(`/owners/${id}/platform-owner`, { isPlatformOwner }),
};

// WhatsApp leads — customers who asked for a service with no working
// backendCode (see whatsappServiceCatalog.js on the backend), or hit a
// pricing failure, via the WhatsApp booking bot. Separate from leadsApi
// (the ads-specific Lead model) — status is only new/contacted/closed.
export const whatsappLeadsApi = {
  getAll      : (params)      => api.get('/whatsapp-leads', { params }),
  updateStatus: (id, status)  => api.patch(`/whatsapp-leads/${id}/status`, { status }),
};

// WhatsApp conversations — every distinct phone active in the booking bot's
// funnel window (medifleet-backend's routes/whatsappRoutes.js /conversations),
// whether they're still live, dropped off mid-flow, or completed a booking.
// Separate from whatsappLeadsApi above (WhatsAppLead — only the
// no-backendCode/pricing-failure dead-ends) and from /funnel (aggregate
// step counts, not one row per conversation).
export const whatsappConversationsApi = {
  getAll    : (params) => api.get('/whatsapp/conversations', { params }),
  // Logs an ops call-back outcome (medifleet-backend's POST /call-outcome) —
  // body: { phone, outcome, followUpAt?, note?, tripId? }.
  logOutcome: (body)   => api.post('/whatsapp/call-outcome', body),
};

// Team inbox on the one WhatsApp number (medifleet-backend routes/waChats.js):
// a chat is addressed by its customerRef, never a number.
//   assign: { userId | null, rev } — owner any; telecaller "Assign to me"
//   intro / handover: send the assignee's introduction card / handover
//   message (inside WhatsApp's 24-hour window only; the server enforces it).
export const waChatsApi = {
  get     : (ref)       => api.get(`/whatsapp-chats/${encodeURIComponent(ref)}`),
  assign  : (ref, body) => api.patch(`/whatsapp-chats/${encodeURIComponent(ref)}/assign`, body),
  intro   : (ref)       => api.post(`/whatsapp-chats/${encodeURIComponent(ref)}/intro`),
  handover: (ref)       => api.post(`/whatsapp-chats/${encodeURIComponent(ref)}/handover`),
  // Two-way chat (medifleet-backend services/waChat.js)
  messages : (ref, before) => api.get(`/whatsapp-chats/${encodeURIComponent(ref)}/messages`, { params: before ? { before } : {} }),
  sendText : (ref, body)   => api.post(`/whatsapp-chats/${encodeURIComponent(ref)}/messages`, body),
  sendImage: (ref, body)   => api.post(`/whatsapp-chats/${encodeURIComponent(ref)}/messages/image`, body),
  takeover : (ref)         => api.post(`/whatsapp-chats/${encodeURIComponent(ref)}/takeover`),
  handback : (ref)         => api.post(`/whatsapp-chats/${encodeURIComponent(ref)}/handback`),
  humanMode: ()            => api.get('/whatsapp-chats/human-mode'), // owner: chats the bot is paused on
  media    : (ref, id)     => api.get(`/whatsapp-chats/${encodeURIComponent(ref)}/media/${id}`, { responseType: 'blob' }),
  // Ambulance photo gallery (photos are never public: fetched with the session)
  gallery           : ()            => api.get('/whatsapp-chats/gallery'),
  galleryPhoto      : (id)          => api.get(`/whatsapp-chats/gallery/${id}/photo`, { responseType: 'blob' }),
  setGalleryPhoto   : (id, dataUrl) => api.put(`/whatsapp-chats/gallery/${id}/photo`, { dataUrl }),   // owner
  deleteGalleryPhoto: (id)          => api.delete(`/whatsapp-chats/gallery/${id}/photo`),            // owner
};

// My WhatsApp introduction profile (medifleet-backend routes/staffProfile.js):
// photo, display name, languages, consent — set by the person themselves.
export const staffProfileApi = {
  me         : ()        => api.get('/staff-profile/me'),
  update     : (body)    => api.put('/staff-profile/me', body),
  setPhoto   : (dataUrl) => api.put('/staff-profile/me/photo', { dataUrl }),
  deletePhoto: ()        => api.delete('/staff-profile/me/photo'),
  // The photo is never public: fetched with the session, shown as a blob URL.
  photo      : (userId = 'me') => api.get(`/staff-profile/${userId}/photo`, { responseType: 'blob' }),
  list       : ()        => api.get('/staff-profile'), // owner
};

// Full permanent call/conversation/trip history for one customer, phone-
// normalised on the backend (medifleet-backend's GET /customer/:phone) —
// no date limit, unlike whatsappConversationsApi.getAll above.
export const whatsappCustomerApi = {
  get: (phone) => api.get(`/whatsapp/customer/${encodeURIComponent(phone)}`),
};

// SEO draft pipeline (medifleet-backend routes/seo.js) — owner-only, and
// nothing here touches savelife.health. Generation is deliberately slow:
// the backend makes two Claude calls plus a similarity sweep, so `generate`
// gets its own long timeout rather than the client default.
//
// The ANTHROPIC_API_KEY lives only in the backend's Render environment. It is
// never sent to, stored in, or read by this app — the browser only ever sees
// the generated draft that comes back.
export const seoApi = {
  generate  : (body)          => api.post('/seo/generate', body, { timeout: 300000 }),
  getAll    : (params)        => api.get('/seo/articles', { params }),
  getById   : (id)            => api.get(`/seo/articles/${id}`),
  update    : (id, body)      => api.put(`/seo/articles/${id}`, body),
  setStatus : (id, body)      => api.put(`/seo/articles/${id}/status`, body),
  // Re-runs every quality gate over an article after a human edit. Slow for
  // the same reason generate is — it makes a Claude fact-check call — so it
  // needs the long timeout rather than the client default.
  recheck   : (id)            => api.post(`/seo/articles/${id}/recheck`, {}, { timeout: 300000 }),
  // Rewrites the blocking claims the last recheck raised, plus a meta
  // description outside its length band. One Claude call, so the same long
  // timeout as recheck and generate.
  repair    : (id)            => api.post(`/seo/articles/${id}/repair`, {}, { timeout: 300000 }),
  // Repair -> recheck, up to twice. Four Claude calls at worst, so it gets
  // the longest timeout of the three.
  autoRepair: (id)            => api.post(`/seo/articles/${id}/auto-repair`, {}, { timeout: 600000 }),
  remove    : (id)            => api.delete(`/seo/articles/${id}`),
  facts     : ()              => api.get('/seo/facts'),
};

// GST invoicing (owner only): parties, service catalog, sale invoices and
// bills of supply. Every figure is computed by the server; `calculate`
// previews what is on screen without saving.
export const invoicingApi = {
  settings       : ()            => api.get('/invoicing/settings'),
  saveSettings   : (d)           => api.put('/invoicing/settings', d, { skipErrorToast: true }),
  setSeriesStart : (d)           => api.put('/invoicing/settings/series', d, { skipErrorToast: true }),
  // Continue the tax-invoice series from a number — deletes the CRM's unpaid
  // tax invoices numbered below it. Preview changes nothing; the run needs
  // confirm: 'DELETE' and is refused if any tax invoice has a payment.
  previewSeriesRestart: (next)   => api.get('/invoicing/settings/series/restart', { params: next ? { next } : {}, skipErrorToast: true }),
  restartSeries  : (next, confirm) => api.post('/invoicing/settings/series/restart', { next, confirm }, { skipErrorToast: true }),
  parties        : (all)         => api.get('/invoicing/parties', { params: all ? { all: 1 } : {} }),
  createParty    : (d)           => api.post('/invoicing/parties', d, { skipErrorToast: true }),
  updateParty    : (id, d)       => api.put(`/invoicing/parties/${id}`, d, { skipErrorToast: true }),
  items          : (all)         => api.get('/invoicing/items', { params: all ? { all: 1 } : {} }),
  createItem     : (d)           => api.post('/invoicing/items', d, { skipErrorToast: true }),
  updateItem     : (id, d)       => api.put(`/invoicing/items/${id}`, d, { skipErrorToast: true }),
  invoices       : (params)      => api.get('/invoicing/invoices', { params }),
  invoice        : (id)          => api.get(`/invoicing/invoices/${id}`),
  calculate      : (d)           => api.post('/invoicing/invoices/calculate', d, { skipErrorToast: true }),
  createInvoice  : (d)           => api.post('/invoicing/invoices', d, { skipErrorToast: true }),
  updateInvoice  : (id, d)       => api.put(`/invoicing/invoices/${id}`, d, { skipErrorToast: true }),
  deleteDraft    : (id)          => api.delete(`/invoicing/invoices/${id}`, { skipErrorToast: true }),
  issue          : (id, rev)     => api.post(`/invoicing/invoices/${id}/issue`, { rev }, { skipErrorToast: true }),
  cancel         : (id, reason)  => api.post(`/invoicing/invoices/${id}/cancel`, { reason }, { skipErrorToast: true }),
  recordPayment  : (id, d)       => api.post(`/invoicing/invoices/${id}/payments`, d, { skipErrorToast: true }),
  // Proforma → a NEW tax invoice (or bill of supply, if every line is exempt)
  // with the next real number; the proforma is kept, marked converted and
  // linked. d: { rev, date? } — date YYYY-MM-DD, default today (IST).
  convertProforma: (id, d)       => api.post(`/invoicing/invoices/${id}/convert-to-tax-invoice`, d, { skipErrorToast: true }),
  // Permanently delete a CANCELLED tax invoice (no money received). Preview
  // says whether its number is reused or leaves a gap; the run needs DELETE.
  previewDeleteCancelled: (id)   => api.get(`/invoicing/invoices/${id}/delete-cancelled`, { skipErrorToast: true }),
  // Monthly auto-bill: a draft for that month from every issued invoice
  // marked "Repeat monthly" (skips any already billed for that month). The
  // flag itself is set with updateInvoice(id, { rev, isMonthly, monthlyStoppedAt }).
  generateMonthly: (year, month) => api.post('/invoicing/generate-monthly', { year, month }, { skipErrorToast: true }),
  deleteCancelled: (id, confirm) => api.post(`/invoicing/invoices/${id}/delete-cancelled`, { confirm }, { skipErrorToast: true }),
};
