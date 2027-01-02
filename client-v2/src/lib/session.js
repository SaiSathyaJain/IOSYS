// Google sign-ins kept in the browser. A Google ID token is valid for about an
// hour; the server checks it on every action that needs it.
const read = (key) => {
    try {
        const v = JSON.parse(localStorage.getItem(key));
        return v && v.exp * 1000 > Date.now() ? v : null;
    } catch {
        return null;
    }
};

// Google credential → { email, name, credential, exp }
export function fromCredential(credential) {
    const payload = JSON.parse(decodeURIComponent(escape(atob(credential.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))));
    return { email: String(payload.email || '').toLowerCase(), name: payload.name || payload.email, credential, exp: payload.exp };
}

export const loadLead = () => read('iosys2.lead');
export const saveLead = (s) => s ? localStorage.setItem('iosys2.lead', JSON.stringify(s)) : localStorage.removeItem('iosys2.lead');

// The admin stays signed in (like the current portal); the credential inside is
// only good for an hour and is refreshed by signing in again when needed.
export const loadAdmin = () => {
    try { return JSON.parse(localStorage.getItem('iosys2.admin')); } catch { return null; }
};
export const saveAdmin = (s) => s ? localStorage.setItem('iosys2.admin', JSON.stringify(s)) : localStorage.removeItem('iosys2.admin');
export const adminCredentialValid = (s) => !!s?.credential && s.exp * 1000 > Date.now() + 60_000;

export const ADMIN_EMAILS = ['coeofficeinward@sssihl.edu.in', 'controller@sssihl.edu.in'];
