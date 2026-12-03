// ── Gmail REST API email sender (CF Workers compatible — no SMTP/TCP) ──────────

/**
 * Exchange refresh token for a short-lived access token.
 */
async function getAccessToken(env) {
    const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            client_id:     env.GMAIL_CLIENT_ID,
            client_secret: env.GMAIL_CLIENT_SECRET,
            refresh_token: env.GMAIL_REFRESH_TOKEN,
            grant_type:    'refresh_token',
        }),
    });
    const data = await res.json();
    if (!data.access_token) {
        throw new Error('Gmail OAuth: failed to get access token — ' + JSON.stringify(data));
    }
    return data.access_token;
}

/**
 * Encode a raw RFC-2822 email string as base64url (required by Gmail API).
 * Uses TextEncoder so it handles UTF-8 subjects/bodies correctly in CF Workers.
 */
function toBase64Url(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * RFC 2047 encode a subject line so non-ASCII chars (em dash, etc.) survive email headers.
 */
function encodeSubject(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return `=?UTF-8?B?${btoa(binary)}?=`;
}

/**
 * Build a minimal RFC-2822 message and base64url-encode it.
 */
function buildRawMessage({ from, to, subject, html }) {
    const msg = [
        `From: ${from}`,
        `To: ${to}`,
        `Subject: ${encodeSubject(subject)}`,
        `MIME-Version: 1.0`,
        `Content-Type: text/html; charset=UTF-8`,
        ``,
        html,
    ].join('\r\n');
    return toBase64Url(msg);
}

// ── Public API ─────────────────────────────────────────────────────────────────

/**
 * Low-level send. Called by weeklyReport.js as sendEmail({ to, subject, html, env }).
 */
export async function sendEmail({ to, subject, html, env }) {
    const accessToken = await getAccessToken(env);
    const raw = buildRawMessage({ from: env.GMAIL_FROM, to, subject, html });

    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw }),
    });

    if (!res.ok) {
        const err = await res.text();
        throw new Error(`Gmail API error ${res.status}: ${err}`);
    }
    return res.json();
}
