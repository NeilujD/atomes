// The camera of a sheet that takes an ISBN (VolumeScan.tsx, ReportVolume.tsx):
// a tap on Scan opens it, the first good ISBN read stops it. As on Check a book.
import type { RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../lib/i18n/i18n';
import { readIsbn } from '../lib/library/ids';
import { cameraProblem, loadReader, openCamera, watchBarcodes } from '../lib/scan/barcode';

export type Camera = 'off' | 'starting' | 'looking';

// `onIsbn`: the first good ISBN read. `onMisread`: a barcode that is no ISBN;
// the camera keeps looking. `onFailed`: the camera stopped; the reader types instead.
export function useIsbnCamera({ onIsbn, onMisread, onFailed }: { onIsbn: (isbn: string) => void; onMisread: (problem: string) => void; onFailed: (problem: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  // Aborted when the camera stops, for any reason (a book read, the sheet closed).
  const scanning = useRef(new AbortController());
  const [camera, setCamera] = useState<Camera>('off');

  useEffect(() => () => scanning.current.abort(), []);

  function stop() {
    scanning.current.abort();
    setCamera('off');
  }

  function fail(problem: string) {
    stop();
    onFailed(problem);
  }

  // A wrong check digit is a misread: keep reading without a word.
  function found(text: string): boolean {
    const read = readIsbn(text);
    if (!('isbn' in read)) {
      if (read.problem !== 'check-digit') onMisread(t(`isbn.${read.problem}`));
      return false;
    }
    navigator.vibrate?.(40);
    stop();
    onIsbn(read.isbn);
    return true;
  }

  async function scan() {
    scanning.current.abort();
    const controller = new AbortController();
    scanning.current = controller;
    const { signal } = controller;
    setCamera('starting');
    let stream: MediaStream;
    try {
      stream = await openCamera();
    } catch (error) {
      return fail(t(`camera.${cameraProblem(error)}`));
    }
    const stopTracks = () => stream.getTracks().forEach((track) => track.stop());
    if (signal.aborted) return stopTracks();
    signal.addEventListener('abort', stopTracks);
    const shown = video.current!;
    shown.srcObject = stream;
    signal.addEventListener('abort', () => (shown.srcObject = null));
    try {
      await shown.play();
      await loadReader();
      if (signal.aborted) return;
      setCamera('looking');
      await watchBarcodes(shown, found, signal);
    } catch {
      if (!signal.aborted) fail(t('scan.no-barcodes'));
    }
  }

  return { camera, video, scan, stop };
}

// Scan (only where the browser can open a camera: HTTPS or loopback; it
// needs a tap), then the camera view while it looks.
export function IsbnCamera({ camera, video, onScan, onStop }: { camera: Camera; video: RefObject<HTMLVideoElement | null>; onScan: () => void; onStop: () => void }) {
  return (
    <>
      {'mediaDevices' in navigator && camera === 'off' && (
        <button class="button" type="button" onClick={onScan}>
          {t('add.scan')}
        </button>
      )}
      <div class="volume-scan-camera" hidden={camera === 'off'}>
        <video class="volume-scan-video" ref={video} muted playsInline />
        <p class="hint" aria-live="polite">
          {camera === 'starting' ? t('add.camera-starting') : t('scan.looking')}
        </p>
        <button class="button button-quiet" type="button" onClick={onStop}>
          {t('add.type-isbn')}
        </button>
      </div>
    </>
  );
}
