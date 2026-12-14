function escapeHtml(value: string): string {
    const entities: Record<string, string> = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    };
    return value.replace(/[&<>"']/g, (character) => entities[character]);
}

function layout(title: string, content: string): string {
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;background:#f1eee6;color:#23372d;font:16px/1.6 Arial,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1eee6"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background:#fffdf8;border:1px solid #ded8c8">
<tr><td style="padding:24px 28px;background:#24392e;color:#fffdf8">
<p style="margin:0;font:32px Georgia,serif">serein.</p>
<p style="margin:4px 0 0;color:#f0dfb9;font-size:11px;letter-spacing:0.28em">SAIGON</p>
</td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 16px;font:32px/1.16 Georgia,serif;color:#24392e">${escapeHtml(title)}</h1>
${content}
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #ded8c8;color:#526356;font-size:13px">Serein Saigon &middot; Hotel reservations</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

export function bookingCodeEmail(code: string): string {
    return layout(
        'Verify your email',
        `<p style="margin:0 0 20px">Enter this code on the Serein booking page to manage your reservations.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:18px 12px;background:#edf0e8;border:1px solid #c9d1bf;border-radius:12px">
<p style="margin:0 0 6px;font-size:12px;font-weight:bold;letter-spacing:0.14em">BOOKING ACCESS CODE</p>
<p style="margin:0;color:#24392e;font:bold 32px/1.3 'Courier New',monospace;letter-spacing:0.16em">${escapeHtml(code)}</p>
</td></tr></table>
<p style="margin:20px 0 0">This code expires in <strong>10 minutes</strong>. Keep it private.</p>
<p style="margin:12px 0 0;color:#526356;font-size:14px">If you did not request this code, you can ignore this email.</p>`,
    );
}

export function bookingStatusEmail(details: {
    confirmed: boolean;
    name: string;
    reference: string;
    rooms: string[];
    stay: string;
    total: string;
    nightlyRates: string[];
    payment: string;
    policy: string;
    deadline: string;
    viewUrl?: string;
}): string {
    const line = (label: string, value: string) =>
        `<tr><td style="padding:8px 12px;color:#526356;vertical-align:top">${label}</td><td style="padding:8px 12px;color:#24392e">${escapeHtml(value)}</td></tr>`;
    const button = details.viewUrl
        ? `<p style="margin:22px 0"><a href="${escapeHtml(details.viewUrl)}" style="display:inline-block;padding:12px 20px;background:#24392e;color:#fffdf8;border-radius:6px;font-weight:bold;text-decoration:none">View reservation</a></p>`
        : '';
    return layout(
        details.confirmed ? 'Your stay is confirmed' : 'Your reservation was cancelled',
        `<p>Hello ${escapeHtml(details.name)},</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0;background:#edf0e8;border:1px solid #c9d1bf">
${line('Reference', details.reference)}
${details.rooms.map((room) => line('Room', room)).join('')}
${line('Dates', details.stay)}
${line('Accepted total', details.total)}
</table>
${button}
<p>${escapeHtml(details.payment)}</p>
<h2 style="margin:22px 0 6px;font:21px Georgia,serif">Nightly rates</h2>
<ul style="margin:0;padding-left:20px">
${details.nightlyRates.map((rate) => `<li>${escapeHtml(rate)}</li>`).join('')}
</ul>
<h2 style="margin:22px 0 6px;font:21px Georgia,serif">Cancellation policy</h2>
<p style="margin:0">${escapeHtml(details.policy)}<br><strong>Deadline:</strong> ${escapeHtml(details.deadline)}</p>`,
    );
}
