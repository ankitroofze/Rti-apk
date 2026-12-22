import { useCallback, useMemo, useRef, useState } from 'react';
import { compressVideo } from '../utils/mediaCompressor';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export default function useVideoCompression() {
  const [state, setState] = useState({ visible: false, progress: 0, errorMessage: '' });
  const progressRef = useRef(0);
  const setProgress = useCallback((next, oneStep = false) => {
    const target = Math.max(1, Math.min(100, Number(next) || 1));
    const value = oneStep ? Math.min(target, progressRef.current + 1) : target;
    progressRef.current = value;
    setState((current) => ({ ...current, progress: value }));
  }, []);
  const finishProgress = useCallback(async () => {
    while (progressRef.current < 100) {
      setProgress(progressRef.current + 1);
      await wait(32);
    }
  }, [setProgress]);
  const compress = useCallback(async (asset, options = {}) => {
    progressRef.current = 1;
    setState({ visible: true, progress: 1, errorMessage: '' });
    try {
      const result = await compressVideo(asset, {
        ...options,
        // Encoder progress callbacks can jump between frames. Display it one
        // percent at a time for a stable, easy-to-read progress bar.
        onProgress: (progress) => setProgress(progress, true),
      });
      if (!result?.ok) {
        setState((current) => ({ ...current, errorMessage: result?.message || 'Video compression failed.' }));
        await wait(2200);
      } else {
        if (result.wasCompressed) await finishProgress();
        else setProgress(100);
        await wait(250);
      }
      return result;
    } catch (error) {
      const result = { ok: false, message: error?.message || 'Video compression failed.' };
      setState((current) => ({ ...current, errorMessage: result.message }));
      await wait(2200);
      return result;
    } finally {
      progressRef.current = 0;
      setState({ visible: false, progress: 0, errorMessage: '' });
    }
  }, [finishProgress, setProgress]);
  return { compress, overlayProps: useMemo(() => state, [state]) };
}
