import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { OperationsDatabase } from '../operations/operations.database';
import type { ReviewState } from './report';

type DuplicateCandidate = {
  id: string;
  description: string;
  quantity: number;
  reviewState: ReviewState;
  createdAt: Date;
  distanceMetres: number;
};

type DuplicateCandidateRow = { requestVersion: number } & (
  DuplicateCandidate | { [Field in keyof DuplicateCandidate]: null }
);

@Injectable()
export class DuplicateCandidatesRepository {
  constructor(private readonly database: OperationsDatabase) {}

  async read(eventId: string, requestId: string) {
    const { rows } = await this.database.suggestionsPool.query<DuplicateCandidateRow>(
      `SELECT source.version AS "requestVersion", candidate.id, candidate.description,
              candidate.requested_quantity AS quantity, candidate.review_state AS "reviewState",
              candidate.created_at AS "createdAt", candidate.distance AS "distanceMetres"
         FROM assistance_request source
         JOIN relief_event event ON event.id = source.event_id AND event.active
         LEFT JOIN LATERAL (
           SELECT r.id, r.description, r.requested_quantity, r.review_state, r.created_at,
                  ST_Distance(r.location, source.location, false) AS distance,
                  abs(extract(epoch FROM r.created_at - source.created_at)) AS time_gap
             FROM assistance_request r
            WHERE r.event_id = source.event_id AND r.category_code = source.category_code
              AND r.id <> source.id AND r.review_state <> 'rejected'
              AND r.created_at BETWEEN source.created_at - interval '72 hours'
                                   AND source.created_at + interval '72 hours'
              AND ST_DWithin(r.location, source.location, 3000, false)
            ORDER BY distance, time_gap, r.id
            LIMIT 30
         ) candidate ON true
        WHERE source.event_id = $1 AND source.id = $2
        ORDER BY candidate.distance, candidate.time_gap, candidate.id`,
      [eventId, requestId],
    ).catch((error: unknown) => {
      if (error instanceof Error && ('code' in error || error.message.includes('timeout'))) {
        throw new ServiceUnavailableException('Possible duplicate reports are temporarily unavailable');
      }
      throw error;
    });

    if (rows.length === 0) throw new NotFoundException('Request not found');

    const candidates: DuplicateCandidate[] = [];
    for (const { requestVersion, ...candidate } of rows) {
      if (candidate.id !== null) candidates.push(candidate);
    }
    return { requestVersion: rows[0].requestVersion, candidates };
  }
}
