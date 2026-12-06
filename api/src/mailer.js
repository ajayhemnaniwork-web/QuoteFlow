import nodemailer from 'nodemailer';

const roleLabels = {
  OWNER_MANAGER: 'owner or manager',
  LEAD_ESTIMATOR: 'lead estimator',
  ESTIMATOR: 'estimator',
  PROCUREMENT_COORDINATOR: 'procurement coordinator',
  PROCUREMENT_MANAGER: 'procurement manager',
  SUPPLIER: 'supplier'
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

export async function sendInvitationEmail({ email, displayName, organizationName, inviterName, role, inviteUrl }) {
  if (process.env.QUOTE_FLOW_DISABLE_EMAIL === '1') return { status: 'disabled' };
  const host = process.env.SMTP_HOST?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!host || !from) return { status: 'not_configured' };

  const port = Number(process.env.SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('QuoteFlow invitation email delivery failed: SMTP_PORT is invalid.');
    return { status: 'failed' };
  }
  const user = process.env.SMTP_USER || '';
  const password = process.env.SMTP_PASSWORD || '';
  if (Boolean(user) !== Boolean(password)) {
    console.error('QuoteFlow invitation email delivery failed: configure both SMTP_USER and SMTP_PASSWORD.');
    return { status: 'failed' };
  }

  const roleLabel = roleLabels[role] || 'team member';
  const safeName = escapeHtml(displayName);
  const safeOrganization = escapeHtml(organizationName);
  const safeInviter = escapeHtml(inviterName);
  const safeRole = escapeHtml(roleLabel);
  const safeUrl = escapeHtml(inviteUrl);
  let transporter;
  try {
    transporter = nodemailer.createTransport({
      host,
      port,
      secure: process.env.SMTP_SECURE === 'true' || port === 465,
      disableFileAccess: true,
      disableUrlAccess: true,
      ...(user ? { auth: { user, pass: password } } : {})
    });
    await transporter.sendMail({
      from,
      to: email,
      subject: `Invitation to join ${organizationName} on QuoteFlow`,
      text: `Hello ${displayName},\n\n${inviterName} invited you to join ${organizationName} on QuoteFlow as a ${roleLabel}.\n\nAccept your invitation and create your account here:\n${inviteUrl}\n\nThis one-time link expires in 72 hours.`,
      html: `<main style="font-family:Arial,sans-serif;color:#203238;max-width:560px;margin:32px auto;line-height:1.6"><p style="color:#648174;font-size:12px;font-weight:bold;letter-spacing:1px">QUOTEFLOW INVITATION</p><h1 style="font-size:24px">Join ${safeOrganization}</h1><p>Hello ${safeName},</p><p>${safeInviter} invited you to join <strong>${safeOrganization}</strong> on QuoteFlow as a ${safeRole}.</p><p><a href="${safeUrl}" style="display:inline-block;background:#1b4148;color:#fff;text-decoration:none;padding:12px 18px;border-radius:6px">Accept invitation</a></p><p style="font-size:13px;color:#71817e">This one-time link expires in 72 hours. If you weren’t expecting this invitation, you can ignore this message.</p></main>`
    });
    return { status: 'sent' };
  } catch (error) {
    console.error('QuoteFlow invitation email delivery failed:', error.message);
    return { status: 'failed' };
  } finally {
    transporter?.close();
  }
}

export async function sendRfqEmail({ email, supplierName, organizationName, projectName, bidNumber, dueDate, items, portalUrl }) {
  if (process.env.QUOTE_FLOW_DISABLE_EMAIL === '1') return { status: 'disabled' };
  const host = process.env.SMTP_HOST?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!host || !from) return { status: 'not_configured' };

  const port = Number(process.env.SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('QuoteFlow RFQ email delivery failed: SMTP_PORT is invalid.');
    return { status: 'failed' };
  }
  const user = process.env.SMTP_USER || '';
  const password = process.env.SMTP_PASSWORD || '';
  if (Boolean(user) !== Boolean(password)) {
    console.error('QuoteFlow RFQ email delivery failed: configure both SMTP_USER and SMTP_PASSWORD.');
    return { status: 'failed' };
  }

  const safeSupplier = escapeHtml(supplierName);
  const safeOrganization = escapeHtml(organizationName);
  const safeProject = escapeHtml(projectName);
  const safeBid = escapeHtml(bidNumber);
  const safeDueDate = escapeHtml(dueDate);
  const safePortalUrl = escapeHtml(portalUrl);
  const subjectProjectName = String(projectName).replace(/[\r\n]+/g, ' ').slice(0, 180);
  const itemText = items.map((item, index) =>
    `${index + 1}. ${item.package_name}${item.quantity ? ` — ${item.quantity} ${item.unit_of_measure || ''}` : ''}${item.specification_reference ? ` — ${item.specification_reference}` : ''}${item.scope_description ? `\n   ${item.scope_description}` : ''}`
  ).join('\n');
  const itemHtml = items.map((item) =>
    `<li><strong>${escapeHtml(item.package_name)}</strong>${item.quantity ? ` — ${escapeHtml(item.quantity)} ${escapeHtml(item.unit_of_measure || '')}` : ''}${item.specification_reference ? `<br>Reference: ${escapeHtml(item.specification_reference)}` : ''}${item.scope_description ? `<p>${escapeHtml(item.scope_description)}</p>` : ''}</li>`
  ).join('');
  let transporter;
  try {
    transporter = nodemailer.createTransport({
      host,
      port,
      secure: process.env.SMTP_SECURE === 'true' || port === 465,
      disableFileAccess: true,
      disableUrlAccess: true,
      ...(user ? { auth: { user, pass: password } } : {})
    });
    await transporter.sendMail({
      from,
      to: email,
      subject: `Quote request: ${subjectProjectName} (${bidNumber})`,
      text: `Hello ${supplierName},\n\n${organizationName} is requesting a quotation for ${projectName} (${bidNumber}). Please respond by ${dueDate}.\n\nRequested items:\n${itemText}\n\nReview the RFQ and submit your quote in the QuoteFlow supplier portal:\n${portalUrl}`,
      html: `<main style="font-family:Arial,sans-serif;color:#203238;max-width:620px;margin:32px auto;line-height:1.6"><p style="color:#648174;font-size:12px;font-weight:bold;letter-spacing:1px">QUOTEFLOW · REQUEST FOR QUOTE</p><h1 style="font-size:24px">Quote requested for ${safeProject}</h1><p>Hello ${safeSupplier},</p><p><strong>${safeOrganization}</strong> requests pricing for bid ${safeBid}. Please respond by <strong>${safeDueDate}</strong>.</p><h2 style="font-size:18px">Requested items</h2><ol>${itemHtml}</ol><p><a href="${safePortalUrl}" style="display:inline-block;background:#1b4148;color:#fff;text-decoration:none;padding:12px 18px;border-radius:6px">Review RFQ and submit quote</a></p></main>`
    });
    return { status: 'sent' };
  } catch (error) {
    console.error('QuoteFlow RFQ email delivery failed:', error.message);
    return { status: 'failed' };
  } finally {
    transporter?.close();
  }
}
