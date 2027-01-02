// Tiny toast bus: toast('Saved', 'success') from anywhere; <Toasts/> renders them.
const listeners = new Set();
let nextId = 1;
export function toast(message, type = 'info') {
    const item = { id: nextId++, message, type };
    listeners.forEach(fn => fn(item));
}
export const onToast = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
