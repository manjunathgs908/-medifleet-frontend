// src/lib/gstInvoiceDoc.js
//
// The printable GST invoice / bill of supply — one standalone page, used
// for the on-screen preview, printing and "Save as PDF" alike. Built only
// from what the server returns for the invoice (GET /invoicing/invoices/:id:
// the invoice, and `print` — issuer, the party as frozen at issue, place of
// supply, amount in words, bank, terms). Nothing is recalculated here: every
// figure printed is a figure the server computed.
//
// A proforma invoice (docType 'proforma') prints the same GST breakup,
// bank details and terms, but is headed PROFORMA INVOICE, carries the
// server's notice that it is not a tax invoice and not valid for ITC, and
// shows no Received / Balance due (nothing is owed on a proforma).
//
// Contents follow Rule 46 (tax invoice) / Rule 49 (bill of supply):
// supplier name, address, GSTIN; number and date; recipient name, address,
// GSTIN and state with code; place of supply with state code; SAC/HSN,
// description, quantity, unit, rate, discount, taxable value, rate and tax
// per line; the CGST/SGST or IGST breakup; reverse-charge statement; total in
// words; signature.
//
// Look: the SaveLife letterhead used on quotations and proforma invoices —
// the website's logo (savelife-web public/savelife-mark-512.png) and brand
// blue, the signature from those documents. The images are ordinary built
// assets (cached by the PWA); printHtml waits for them to load before it
// opens the print dialog, so a printed or saved PDF always has them.
//
// Unlike trip bills and receipts (lib/customerDocs.js), a GST invoice is
// signed by the proprietor by name, as on the quotations.
import { esc, rs } from './customerDocs';
import logoUrl from '../assets/invoice/savelife-logo.png';
import signatureUrl from '../assets/invoice/signature.png';

const BRAND = {
  navy: '#1E4FA3',      // website "Save" / wordmark blue
  blue: '#1677E8',      // website primary brand blue
  tint: '#EEF4FC',      // label cells and boxes
  line: '#C9D8EE',
  tagline: '24x7 Private Ambulance & Medical Transport',
};
const SIGNATORY = { name: 'G. S. Manjunath', title: 'Proprietor & Authorised Signatory' };

const day = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
};
const qty = (milli) => (milli / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 });
const TAX_LABEL = { exempt: 'Exempt', nil: 'Nil rated', non_gst: 'Non-GST' };
const webHost = (url) => String(url || '').replace(/^https?:\/\//, '').replace(/\/$/, '');

const STYLE = `
/* One full A4 page. margin:0 leaves the browser no margin to draw its URL /
   date / page-number header and footer in; the sheet's own padding is the
   white space instead. */
@page{size:A4;margin:0}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
html,body{margin:0;padding:0;background:#fff}
body{font-family:"Segoe UI",system-ui,Arial,sans-serif;color:#1f2937;font-size:13px;line-height:1.45}
/* The page itself: A4 wide and (at least) A4 tall, a column. The spare
   height is shared between the small .gap spacers between sections, so a
   short invoice fills the page evenly with the footer at the bottom and no
   single large hole. The script at the end fits a long invoice on one page. */
.sheet{width:210mm;min-height:296.5mm;padding:9.5mm 11mm 8mm;margin:0 auto;background:#fff;display:flex;flex-direction:column}
@media screen{body{background:#f3f4f6}.sheet{box-shadow:0 1px 4px rgba(0,0,0,.12);margin:12px auto}}
.gap{flex:1 1 0;min-height:0;max-height:22mm}
.top{display:flex;justify-content:space-between;align-items:flex-start;gap:20px}
.brand{display:flex;align-items:center;gap:12px}
.logo{width:48px;height:65px;overflow:hidden;position:relative;flex:none}
.logo img{position:absolute;width:90px;height:90px;left:-21px;top:-12.5px}
.name{font-size:27px;font-weight:700;color:${BRAND.navy};letter-spacing:-.2px;line-height:1.1}
.tagline{color:${BRAND.blue};font-weight:600;font-size:13px;margin-top:3px}
.doc{text-align:right;min-width:210px}
.doc .title{font-size:19px;font-weight:800;color:${BRAND.navy};letter-spacing:.6px}
.doc table{margin-left:auto;margin-top:4px;border-collapse:collapse}
.doc td{padding:1px 0 1px 10px;font-size:13px}
.doc td.k{color:#6b7280;text-align:right}.doc td.v{font-weight:600;text-align:right}
.issuer{margin-top:9px;color:#4b5563;font-size:12.5px;line-height:1.5}
.issuer strong{color:#1f2937}
.rule{height:3px;background:${BRAND.navy};margin:10px 0 12px;border-radius:2px;flex:none}
.stamp{display:inline-block;margin-top:6px;padding:2px 10px;border:2px solid;font-weight:800;font-size:12.5px;letter-spacing:1px}
.stamp.cancel{color:#b42318;border-color:#b42318}.stamp.draft{color:#6b7280;border-color:#6b7280}
.stamp.converted{color:#1E4FA3;border-color:#1E4FA3}
/* Proforma: the not-a-tax-invoice notice, right under the letterhead. */
.notice{border:1.5px solid #B54708;background:#FFF7ED;color:#7A2E0E;border-radius:6px;padding:7px 12px;margin:0 0 12px;font-size:12.5px;font-weight:600;break-inside:avoid;flex:none}
.parties{display:grid;grid-template-columns:1.25fr 1fr;gap:12px}
.parties.three{grid-template-columns:1.15fr 1fr .95fr;gap:10px}
.card{border:1px solid ${BRAND.line};border-radius:6px;overflow:hidden;break-inside:avoid}
.card h3{margin:0;background:${BRAND.tint};color:${BRAND.navy};font-size:11.5px;letter-spacing:.6px;text-transform:uppercase;padding:5px 10px}
.card .body{padding:6px 10px}
.card .pname{font-weight:700;font-size:14px;color:#111827}
.kv{display:grid;grid-template-columns:auto 1fr;gap:2px 10px}.kv .k{color:#6b7280}
/* The line items: a bordered box with a few blank rows' worth of room below
   the last line — it does not stretch to fill the page. */
.items-box{flex:none;border:1px solid ${BRAND.line};border-radius:6px;overflow:hidden;min-height:30mm;margin-top:12px}
table.items,table.tax{border-collapse:collapse;width:100%}
table.items th,table.tax th{background:${BRAND.navy};color:#fff;font-weight:600;text-align:left;padding:8px 10px;font-size:12.5px}
table.items td,table.tax td{padding:9px 10px;border-bottom:1px solid ${BRAND.line};vertical-align:top;font-size:13px}
table.items tr,table.tax tr{break-inside:avoid}
table.items tr:nth-child(even) td{background:#fafcff}
.n,table.items th.n,table.tax th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.small{font-size:11.5px;color:#6b7280}
.section-title{font-size:11.5px;font-weight:700;color:${BRAND.navy};text-transform:uppercase;letter-spacing:.6px;margin:12px 0 5px}
.lower{display:grid;grid-template-columns:1.25fr 1fr;gap:16px;margin-top:12px;align-items:start}
.totals{border:1px solid ${BRAND.line};border-radius:6px;overflow:hidden;break-inside:avoid}
.totals table{width:100%;border-collapse:collapse}
.totals td{padding:6px 11px;border-bottom:1px solid ${BRAND.line};font-size:13px}
.totals tr.grand td{background:${BRAND.navy};color:#fff;font-weight:700;font-size:16px;border-bottom:0}
.totals tr.due td{font-weight:700;color:${BRAND.navy}}
.words{background:${BRAND.tint};border-left:3px solid ${BRAND.navy};padding:9px 11px;border-radius:4px;font-size:13px}
.notes{font-size:12.5px;line-height:1.5}
.notes p{margin:0 0 6px}
/* Bank details: one full-width strip under the totals and signature. */
.bank{background:${BRAND.tint};border:1px solid ${BRAND.line};border-radius:6px;padding:7px 12px;margin-top:12px;break-inside:avoid;font-size:12px;flex:none}
.bank .section-title{margin:0 0 4px}
.bankrow{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 14px}
.bankrow .k{display:block;color:#6b7280;font-size:10.5px}
.sign{margin-top:12px;break-inside:avoid;font-size:13px}
.sign img{height:46px;display:block;margin:4px 0 2px}
.sign .who{font-weight:700;color:#111827}
.footer{margin-top:12px;background:${BRAND.navy};color:#fff;text-align:center;padding:10px 12px;border-radius:4px;font-size:12.5px;break-inside:avoid;flex:none}
.gen{text-align:center;color:#9ca3af;font-size:11px;margin-top:5px;flex:none}
/* A long invoice: the tighter spacing and smaller type, applied by the
   script before any scaling, so text stays as large as possible. */
.sheet.compact{font-size:11px;line-height:1.35;padding:9mm 10mm 8mm}
.compact .name{font-size:22px}.compact .tagline{font-size:11px}
.compact .doc .title{font-size:16px}.compact .doc td{font-size:11px;padding:0 0 0 8px}
.compact .issuer{margin-top:6px;font-size:10.5px;line-height:1.4}
.compact .rule{margin:8px 0 10px}
.compact .card h3{padding:4px 8px;font-size:9.5px}
.compact .card .body{padding:5px 8px}
.compact .card .pname{font-size:11.5px}
.compact .items-box{min-height:0;margin-top:10px}
.compact table.items th,.compact table.tax th{padding:5px 7px;font-size:10.5px}
.compact table.items td,.compact table.tax td{padding:4px 7px;font-size:11px}
.compact .small{font-size:9.5px}
.compact .section-title{margin:8px 0 3px;font-size:9.5px}
.compact .lower{margin-top:9px;gap:12px}
.compact .totals td{padding:4px 8px;font-size:11px}
.compact .totals tr.grand td{font-size:12.5px}
.compact .words{padding:5px 8px;font-size:11px}
.compact .notes{font-size:10px;line-height:1.35}
.compact .notes p{margin:0 0 3px}
.compact .bank{padding:5px 8px;margin-top:8px;font-size:11px}
.compact .bankrow .k{font-size:9.5px}
.compact .sign{margin-top:8px;font-size:11px}
.compact .sign img{height:38px}
.compact .footer{margin-top:10px;padding:6px 10px;font-size:10.5px}
.compact .notice{padding:5px 8px;margin-bottom:9px;font-size:11px}
`;

// Keeps the invoice on one A4 page, filled. A short invoice simply fills the
// page (the sheet is A4 tall; the spare height is shared by the .gap
// spacers). If the full-size invoice is a little taller than a page it is
// scaled down by at most 10% so it fills exactly one page with the same
// look; if it is longer than that it first gets the tighter spacing, then
// is scaled (never below 70%). Scaling widens and lengthens the sheet to
// match, so it still covers the whole page. The sheet has a fixed width, so
// this measures correctly even in the hidden print frame. Runs as the page
// loads and again just before printing.
const FIT_ONE_PAGE = `(function(){
  var s=document.querySelector('.sheet'); if(!s) return;
  var page=297*96/25.4-2;
  function natural(){ return s.getBoundingClientRect().height; }
  function scale(z){ s.style.zoom=z; s.style.width=(210/z)+'mm'; s.style.minHeight=(296.5/z)+'mm'; }
  function fit(){
    s.classList.remove('compact'); s.style.zoom=''; s.style.width=''; s.style.minHeight='0';
    var h=natural();
    if(h<=page){ s.style.minHeight=''; return; }
    if(page/h>=0.9){ scale(page/h); return; }
    s.classList.add('compact'); h=natural();
    if(h<=page){ s.style.minHeight=''; return; }
    scale(Math.max(0.7,page/h));
  }
  fit(); window.addEventListener('beforeprint',fit);
})();`;

function addressLines(a) {
  if (!a) return '';
  return [a.line1, a.line2, [a.city, a.pincode].filter(Boolean).join(' - ')].filter(Boolean).map(esc).join('<br>');
}

export function gstInvoiceHtml({ invoice: inv, print: p }) {
  const isBos = inv.docType === 'bill_of_supply';
  const isPf = inv.docType === 'proforma';
  const intra = inv.supplyType === 'intra';
  const party = p.party || {};
  const issuer = p.issuer || {};
  const anyDiscount = inv.lines.some((l) => l.discountPaise > 0);
  const docWord = isPf ? 'Proforma' : isBos ? 'Bill' : 'Invoice';
  const genWord = isPf ? 'proforma invoice' : docWord.toLowerCase();

  // ── Lines ────────────────────────────────────────────────
  const lines = inv.lines.map((l, i) => `<tr>
    <td>${i + 1}</td>
    <td><strong>${esc(l.name)}</strong>${l.description ? `<div class="small">${esc(l.description)}</div>` : ''}</td>
    <td>${esc(l.code || '')}</td>
    <td class="n">${qty(l.qtyMilli)} ${esc(l.unit || '')}</td>
    <td class="n">${rs(l.ratePaise)}</td>
    ${anyDiscount ? `<td class="n">${l.discountPaise ? rs(l.discountPaise) : '—'}</td>` : ''}
    <td class="n">${rs(l.taxablePaise)}</td>
    ${isBos ? '' : `<td class="n">${l.taxType === 'taxable' ? `${rs(l.taxPaise)}<div class="small">${l.gstRate}%</div>` : esc(TAX_LABEL[l.taxType] || '—')}</td>`}
    <td class="n"><strong>${rs(l.totalPaise)}</strong></td></tr>`).join('');

  // ── GST breakup, one row per rate ────────────────────────
  const t = inv.totals;
  const breakup = isBos || !inv.taxSummary?.length ? '' : `
    <div class="section-title">GST breakup</div>
    <table class="tax"><thead><tr>
      <th>GST rate</th><th class="n">Taxable value</th>
      ${intra ? '<th class="n">CGST rate</th><th class="n">CGST amount</th><th class="n">SGST rate</th><th class="n">SGST amount</th>'
    : '<th class="n">IGST rate</th><th class="n">IGST amount</th>'}
      <th class="n">Total tax</th></tr></thead><tbody>
    ${inv.taxSummary.map((r) => `<tr><td>${r.gstRate}%</td><td class="n">${rs(r.taxablePaise)}</td>
      ${intra ? `<td class="n">${r.gstRate / 2}%</td><td class="n">${rs(r.cgstPaise)}</td><td class="n">${r.gstRate / 2}%</td><td class="n">${rs(r.sgstPaise)}</td>`
    : `<td class="n">${r.gstRate}%</td><td class="n">${rs(r.igstPaise)}</td>`}
      <td class="n">${rs(r.cgstPaise + r.sgstPaise + r.igstPaise)}</td></tr>`).join('')}
    </tbody></table>`;

  // ── Totals ───────────────────────────────────────────────
  const received = inv.receivedPaise || 0;
  const totals = [
    ['Taxable value', rs(t.taxablePaise)],
    ...(isBos ? [] : intra ? [['CGST', rs(t.cgstPaise)], ['SGST', rs(t.sgstPaise)]] : [['IGST', rs(t.igstPaise)]]),
    ...(t.roundOffPaise ? [['Round off', `${t.roundOffPaise > 0 ? '+' : '−'}${rs(Math.abs(t.roundOffPaise))}`]] : []),
  ];

  const bank = p.bank || {};
  const transport = inv.transport && Object.values(inv.transport).some(Boolean) ? inv.transport : null;
  // The site this invoice is for (one invoice per site for multi-site clients).
  const site = inv.serviceLocation?.siteName ? inv.serviceLocation : null;

  // ── Notes ────────────────────────────────────────────────
  const notes = [
    inv.description ? `<p><strong>Description:</strong> ${esc(inv.description)}</p>` : '',
    isBos ? '<p>Bill of supply — this supply is exempt from GST; no tax is charged.</p>' : '',
    inv.reverseCharge ? '<p><strong>Reverse charge:</strong> GST on this supply is payable by the recipient under reverse charge and is not included in the amount due.</p>' : '',
    p.terms ? `<p><strong>Terms &amp; conditions</strong><br>${esc(p.terms).replace(/\n/g, '<br>')}</p>` : '',
  ].filter(Boolean).join('');

  const contacts = [
    issuer.phone && `Call ${esc(issuer.phone)}`,
    issuer.whatsapp && `WhatsApp ${esc(issuer.whatsapp)}`,
    issuer.email && esc(issuer.email),
    issuer.website && esc(webHost(issuer.website)),
  ].filter(Boolean).join('&nbsp; | &nbsp;');

  const body = `
  <div class="top">
    <div>
      <div class="brand">
        <div class="logo"><img src="${logoUrl}" alt="SaveLife"></div>
        <div><div class="name">${esc(issuer.name)}</div><div class="tagline">${esc(BRAND.tagline)}</div></div>
      </div>
      <div class="issuer">
        ${esc(issuer.address || '')}<br>
        ${[issuer.phone && `Call: ${esc(issuer.phone)}`, issuer.whatsapp && `WhatsApp: ${esc(issuer.whatsapp)}`].filter(Boolean).join(' &nbsp;|&nbsp; ')}<br>
        ${[issuer.email && `Email: ${esc(issuer.email)}`, issuer.website && `Web: ${esc(webHost(issuer.website))}`].filter(Boolean).join(' &nbsp;|&nbsp; ')}<br>
        <strong>GSTIN: ${esc(issuer.gstin)}</strong> &nbsp;|&nbsp; State: ${esc(issuer.stateCode)}-${esc(issuer.stateName)}${issuer.udyam ? ` &nbsp;|&nbsp; Udyam: ${esc(issuer.udyam)}` : ''}
      </div>
    </div>
    <div class="doc">
      <div class="title">${esc(String(p.title || '').toUpperCase())}</div>
      <table>
        <tr><td class="k">${docWord} No:</td><td class="v">${esc(inv.number || 'Draft')}</td></tr>
        <tr><td class="k">Date:</td><td class="v">${day(inv.date)}</td></tr>
        <tr><td class="k">Place of supply:</td><td class="v">${esc(inv.placeOfSupply)}-${esc(p.placeOfSupplyName || '')}</td></tr>
        <tr><td class="k">Reverse charge:</td><td class="v">${inv.reverseCharge ? 'Yes' : 'No'}</td></tr>
        ${isPf ? '' : `<tr><td class="k">Payment:</td><td class="v">${inv.paymentMode === 'cash' ? 'Cash' : 'Credit'}</td></tr>`}
        ${!isPf && inv.proformaNumber ? `<tr><td class="k">Against proforma:</td><td class="v">${esc(inv.proformaNumber)}</td></tr>` : ''}
      </table>
      ${inv.status === 'cancelled' ? '<div class="stamp cancel">CANCELLED</div>' : ''}
      ${inv.status === 'draft' ? `<div class="stamp draft">DRAFT — NOT ${isPf ? 'SENT' : 'ISSUED'}</div>` : ''}
      ${inv.status === 'converted' ? `<div class="stamp converted">CONVERTED${inv.convertedToNumber ? ` → ${esc(inv.convertedToNumber)}` : ''}</div>` : ''}
    </div>
  </div>
  <div class="rule"></div>
  ${p.notice ? `<div class="notice">${esc(p.notice)}</div>` : ''}

  <div class="parties${site ? ' three' : ''}">
    <div class="card"><h3>Bill to</h3><div class="body">
      <div class="pname">${esc(party.name)}</div>
      ${party.address ? `<div>${addressLines(party.address)}</div>` : ''}
      <div class="kv" style="margin-top:4px">
        ${party.phone ? `<span class="k">Contact</span><span>${esc(party.phone)}</span>` : ''}
        <span class="k">GSTIN</span><span>${party.gstin ? `<strong>${esc(party.gstin)}</strong>` : 'Unregistered'}</span>
        <span class="k">State</span><span>${esc(party.stateCode)}-${esc(party.stateName || '')}</span>
      </div>
    </div></div>
    ${site ? `<div class="card"><h3>Service location</h3><div class="body">
      <div class="pname">${esc(site.siteName)}</div>
      ${site.address ? `<div>${esc(site.address).replace(/\n/g, '<br>')}</div>` : ''}
      ${site.attention ? `<div style="margin-top:4px"><span class="k" style="color:#6b7280">Kind attn:</span> <strong>${esc(site.attention)}</strong></div>` : ''}
    </div></div>` : ''}
    <div class="card"><h3>${transport ? 'Transportation details' : 'Supply details'}</h3><div class="body"><div class="kv">
      ${transport?.driverName ? `<span class="k">Driver</span><span>${esc(transport.driverName)}</span>` : ''}
      ${transport?.vehicleNumber ? `<span class="k">Vehicle</span><span>${esc(transport.vehicleNumber)}</span>` : ''}
      ${transport?.pickup ? `<span class="k">Pickup</span><span>${esc(transport.pickup)}</span>` : ''}
      ${transport?.drop ? `<span class="k">Drop</span><span>${esc(transport.drop)}</span>` : ''}
      <span class="k">Supply</span><span>${intra ? 'Intra-state' : 'Inter-state'}${isBos ? '' : intra ? ' (CGST + SGST)' : ' (IGST)'}</span>
      <span class="k">Document</span><span>${isPf ? 'Proforma invoice (not a tax invoice)' : isBos ? 'Bill of supply (exempt)' : 'Tax invoice'}</span>
    </div></div></div>
  </div>

  <div class="gap"></div>
  <div class="items-box"><table class="items"><thead><tr><th>#</th><th>Description</th><th>HSN/SAC</th><th class="n">Qty</th><th class="n">Rate</th>${anyDiscount ? '<th class="n">Discount</th>' : ''}<th class="n">Taxable value</th>${isBos ? '' : '<th class="n">GST</th>'}<th class="n">Amount</th></tr></thead>
  <tbody>${lines}</tbody></table></div>
  <div class="gap"></div>
  ${breakup}

  <div class="gap"></div>
  <div class="lower">
    <div>
      <div class="words"><strong>Amount in words:</strong> ${esc(p.amountInWords)}</div>
      ${notes ? `<div class="section-title">Notes</div><div class="notes">${notes}</div>` : ''}
    </div>
    <div>
      <div class="totals"><table>
        ${totals.map(([k, v]) => `<tr><td>${k}</td><td class="n">${v}</td></tr>`).join('')}
        <tr class="grand"><td>Total</td><td class="n">${rs(t.grandTotalPaise)}</td></tr>
        ${isPf ? '' : `<tr><td>Received</td><td class="n">${rs(received)}</td></tr>
        <tr class="due"><td>Balance due</td><td class="n">${rs(t.grandTotalPaise - received)}</td></tr>`}
      </table></div>
      <div class="sign">
        For <strong>${esc(p.signatory || issuer.name)}</strong>
        <img src="${signatureUrl}" alt="Signature">
        <div class="who">${esc(SIGNATORY.name)}</div>
        <div class="small">${esc(SIGNATORY.title)}</div>
      </div>
    </div>
  </div>

  <div class="bank">
    <div class="section-title">Bank details</div>
    <div class="bankrow">
      ${bank.holder ? `<div><span class="k">Account name</span>${esc(bank.holder)}</div>` : ''}
      ${bank.name ? `<div><span class="k">Bank</span>${esc(bank.name)}</div>` : ''}
      ${bank.accountNo ? `<div><span class="k">Account no.</span><strong>${esc(bank.accountNo)}</strong></div>` : ''}
      ${bank.ifsc ? `<div><span class="k">IFSC</span>${esc(bank.ifsc)}</div>` : ''}
      ${p.upiId ? `<div><span class="k">UPI</span>${esc(p.upiId)}</div>` : ''}
      ${!bank.accountNo && !p.upiId ? '<div>Add bank details in GST Invoicing → Settings.</div>' : ''}
    </div>
  </div>

  <div class="gap"></div>
  <div class="footer">${contacts}</div>
  <div class="gen">This is a computer generated ${genWord}.</div>`;

  const title = `${p.title} ${inv.number || 'draft'}`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${STYLE}</style></head><body><div class="sheet">${body}</div><script>${FIT_ONE_PAGE}</script></body></html>`;
}
