import { useCallback, useMemo, useState } from 'react';
import { compressVideo } from '../utils/mediaCompressor';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export default function useVideoCompression() {
  const [state, setState] = useState({ visible: false, progress: 0, errorMessage: '' });
  const compress = useCallback(async (asset, options = {}) => {
    setState({ visible: true, progress: 1, errorMessage: '' });
    try {
      const result = await compressVideo(asset, {
        ...options,
        onProgress: (progress) => setState((current) => ({ ...current, progress: Math.max(1, Math.min(100, Number(progress) || 1)) })),
      });
      if (!result?.ok) {
        setState((current) => ({ ...current, errorMessage: result?.message || 'Video compression failed.' }));
        await wait(2200);
      } else {
        setState((current) => ({ ...current, progress: 100 }));
        await wait(250);
      }
      return result;
    } catch (error) {
      const result = { ok: false, message: error?.message || 'Video compression failed.' };
      setState((current) => ({ ...current, errorMessage: result.message }));
      await wait(2200);
      return result;
    } finally {
      setState({ visible: false, progress: 0, errorMessage: '' });
    }
  }, []);
  return { compress, overlayProps: useMemo(() => state, [state]) };
}
