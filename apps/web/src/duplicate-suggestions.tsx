import { useEffect, useRef, useState } from 'react';
import { EMBEDDING_THRESHOLD } from './duplicate-scoring';
import { readRequest } from './resident-api';
import type { GetToken, RequestDetail, RequestSummary } from './resident-api';

interface Candidate extends Pick<RequestSummary, 'id' | 'quantity' | 'reviewState' | 'createdAt'> {
  description: string;
  distanceMetres: number;
}

interface CandidateResponse {
  requestVersion: number;
  candidates: Candidate[];
}

interface SuggestionsProps {
  eventId: string;
  getToken: GetToken;
  detail: RequestDetail;
  onChoose: (id: string) => void;
  onRefresh: () => void;
  reviewLabels: Record<string, string>;
  formatDate: (date: Date) => string;
}

function scoreDescriptions(descriptions: string[], signal: AbortSignal): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./duplicate-embeddings.worker.ts', import.meta.url), { type: 'module' });
    const fail = () => {
      cleanup();
      reject(new Error('Suggestions are unavailable. You can still review this request manually.'));
    };
    const timeout = window.setTimeout(fail, 90_000);
    const cleanup = () => {
      window.clearTimeout(timeout);
      signal.removeEventListener('abort', fail);
      worker.terminate();
    };
    signal.addEventListener('abort', fail, { once: true });
    worker.onerror = (event) => {
      event.preventDefault();
      fail();
    };
    worker.onmessageerror = fail;
    worker.onmessage = ({ data }: MessageEvent<{ scores?: number[] }>) => {
      if (data.scores?.length !== descriptions.length - 1 || !data.scores.every(Number.isFinite)) {
        fail();
        return;
      }
      cleanup();
      resolve(data.scores);
    };
    worker.postMessage(descriptions);
  });
}

type SearchState =
  | { kind: 'idle' | 'loading' | 'stale' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; candidates: (Candidate & { score: number })[] };

export function DuplicateSuggestions({ eventId, getToken, detail, onChoose, onRefresh, reviewLabels, formatDate }: SuggestionsProps) {
  const [state, setState] = useState<SearchState>({ kind: 'idle' });
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function search() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    setState({ kind: 'loading' });
    try {
      const result = await readRequest<CandidateResponse>(eventId, getToken,
        `/${encodeURIComponent(detail.id)}/duplicate-candidates`, signal);
      if (signal.aborted) return;
      if (result.requestVersion !== detail.version) {
        setState({ kind: 'stale' });
        return;
      }
      if (result.candidates.length === 0) {
        setState({ kind: 'ready', candidates: [] });
        return;
      }

      const scores = await scoreDescriptions([detail.description, ...result.candidates.map((item) => item.description)], signal);
      const candidates = result.candidates.map((candidate, index) => ({ ...candidate, score: scores[index] }))
        .filter(({ score }) => score >= EMBEDDING_THRESHOLD)
        .sort((left, right) => right.score - left.score);
      if (!signal.aborted) setState({ kind: 'ready', candidates });
    } catch (reason) {
      if (!signal.aborted) {
        setState({ kind: 'error', message: reason instanceof Error ? reason.message : 'Suggestions are unavailable.' });
      }
    } finally {
      active.current = null;
    }
  }

  return (
    <section aria-labelledby="duplicate-suggestions-heading">
      <h3 id="duplicate-suggestions-heading">Possible duplicate reports</h3>
      <p>Confirm the recipient and need independently before linking reports.</p>
      <button type="button" disabled={state.kind === 'loading' || state.kind === 'stale'} onClick={() => void search()}>
        Find possible duplicates
      </button>
      {state.kind === 'loading' && <p role="status">Checking nearby reports. You can continue reviewing below.</p>}
      {state.kind === 'error' && <p role="alert">{state.message}</p>}
      {state.kind === 'stale' && <>
        <p role="alert">This request changed. Refresh its details before searching again.</p>
        <button type="button" onClick={onRefresh}>Refresh request details</button>
      </>}
      {state.kind === 'ready' && <>
        <p role="status">{state.candidates.length === 0 ? 'No suggestions found.' :
          `${state.candidates.length} possible ${state.candidates.length === 1 ? 'match' : 'matches'} found.`}</p>
        {state.candidates.length > 0 && <ol className="request-activity">
          {state.candidates.map((candidate) => (
            <li key={candidate.id}>
              <strong>{candidate.quantity} {detail.unit} · {reviewLabels[candidate.reviewState]}</strong>
              <p><time dateTime={candidate.createdAt}>{formatDate(new Date(candidate.createdAt))}</time>
                {' · '}{Math.round(candidate.distanceMetres)} m away</p>
              <p className="description">{candidate.description}</p>
              <button type="button" onClick={() => onChoose(candidate.id)}>Use this ID in the link form</button>
            </li>
          ))}
        </ol>}
      </>}
    </section>
  );
}
