/**
 * Verify a Google Sign-In ID token (the `credential` from @react-oauth/google).
 *
 * Google's tokeninfo endpoint checks the signature and expiry; we then check the
 * token was issued for this app (aud) and the email is verified. Returns
 * { email, name } on success, or null for a missing, expired or foreign token.
 */
export async function verifyGoogleIdToken(idToken, env) {
    if (!idToken || typeof idToken !== 'string') return null;
    if (!env.GOOGLE_CLIENT_ID) {
        console.error('verifyGoogleIdToken: GOOGLE_CLIENT_ID is not configured');
        return null;
    }

    const res = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
    );
    if (!res.ok) return null; // invalid or expired

    const info = await res.json();
    if (info.aud !== env.GOOGLE_CLIENT_ID) return null;
    if (info.email_verified !== 'true' && info.email_verified !== true) return null;

    return { email: String(info.email).toLowerCase(), name: info.name || '' };
}
