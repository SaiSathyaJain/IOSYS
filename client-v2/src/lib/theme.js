import { useEffect, useState } from 'react';

export function useTheme() {
    const [theme, setTheme] = useState(() => localStorage.getItem('iosys2.theme') || 'light');
    useEffect(() => {
        document.documentElement.dataset.theme = theme;
        localStorage.setItem('iosys2.theme', theme);
    }, [theme]);
    return [theme, () => setTheme(t => (t === 'dark' ? 'light' : 'dark'))];
}
