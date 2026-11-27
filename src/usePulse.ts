import { useEffect, useState, useCallback } from 'react';
import type { Snapshot, Activity, Sample } from './types';

export function usePulse() {
    const [state, setState] = useState<Snapshot | null>(null);
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const [overlay, setOverlay] = useState(false);
    const [overlayPending, setOverlayPending] = useState(false);
    const [now, setNow] = useState(Date.now());
    const load = useCallback(() => window.pulse.state().then(s => {
        setState(s);
        setOverlay(!!s.overlay);
        setError('');
    }).catch(e => setError(String(e.message ?? e))), []);
    useEffect(() => {
        const un = [
            window.pulse.onState(s => setState(s)),
            window.pulse.onSample((s: Sample) => setState(old => old ? { ...old, last: s, count: old.count + 1, history: [...old.history, s].slice(-180) } : old)),
            window.pulse.onPreview((s: Sample) => setState(old => old && !old.running ? { ...old, last: s, previewCount: old.previewCount + 1, history: [...old.history, s].slice(-180) } : old)),
            window.pulse.onActivity((a: Activity) => setState(old => old ? { ...old, logs: [a, ...old.logs].slice(0, 150), events: old.events + 1 } : old)),
            window.pulse.onOverlay(setOverlay)
        ];
        void load();
        const t = setInterval(() => setNow(Date.now()), 1000);
        return () => {
            un.forEach(f => f());
            clearInterval(t);
        };
    }, [load]);
    const action = useCallback(async (fn: () => Promise<Snapshot>) => {
        setPending(true);
        setError('');
        try {
            setState(await fn());
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setPending(false);
        }
    }, []);
    const task = useCallback(async (fn: () => Promise<unknown>) => {
        setError('');
        try {
            await fn();
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    }, []);
    const toggleOverlay = useCallback(async () => {
        setOverlayPending(true);
        setError('');
        try {
            setOverlay(await window.pulse.toggleOverlay());
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setOverlayPending(false);
        }
    }, []);
    return {
        state,
        toggleOverlay,
        overlayPending,
        error,
        setError,
        pending,
        overlay,
        now,
        load,
        action,
        task
    };
}
