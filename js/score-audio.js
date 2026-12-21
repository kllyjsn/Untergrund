import { scoreKinds } from './engine.js';
import { loadBand, bandKit } from './livekit.js';
import { loadPiece, pieceScore } from './repertoire.js';

const PIANO_KINDS = ['pianoext', 'pianoextsoft', 'piano', 'pianosoft'];

export async function preloadScore(spec, { includePiano = true } = {}) {
  if (spec?.piece) await loadPiece(spec.piece);
  const kinds = scoreKinds(spec);
  return Promise.all((includePiano ? [...new Set([...kinds, ...PIANO_KINDS])] : kinds).map((k) => loadBand(k)));
}

// True when the score and every recording it plays are already here (then playback needn't wait at all).
export const scoreReady = (spec) => (!spec?.piece || !!pieceScore(spec.piece)) && scoreKinds(spec).every((k) => bandKit(k));
export const loadPiano = () => Promise.all(PIANO_KINDS.map((k) => loadBand(k)));

export function prepareRoomScore(state) {
  const spec = state.patterns?.[state.current]?.score;
  if (!spec || scoreReady(spec)) return null;
  let timer;
  return Promise.race([
    preloadScore(spec, { includePiano: false }).catch(() => {}),
    new Promise((resolve) => { timer = setTimeout(resolve, 30000); }),
  ]).finally(() => clearTimeout(timer));
}
