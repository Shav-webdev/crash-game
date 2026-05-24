/**
 * Wire protocol between client and server.
 *
 * Modeled as discriminated unions so `switch (msg.type)` gives exhaustive type
 * narrowing in TS. In a real iGaming codebase this file would be generated
 * from a schema (protobuf / OpenAPI / JSON schema) and shared between FE/BE.
 */

export type RoundId = string;

/** Server -> Client */
export type ServerMsg =
  | { type: "round_start"; roundId: RoundId; bettingEndsAt: number }
  | { type: "running"; roundId: RoundId; startedAt: number }
  | { type: "tick"; roundId: RoundId; multiplier: number; t: number }
  | { type: "crashed"; roundId: RoundId; final: number; t: number }
  | { type: "bet_ack"; roundId: RoundId; amount: number }
  | { type: "bet_reject"; roundId: RoundId; reason: string }
  | { type: "cashout_ack"; roundId: RoundId; multiplier: number; payout: number }
  | { type: "cashout_reject"; roundId: RoundId; reason: string };

/** Client -> Server */
export type ClientMsg =
  | { type: "place_bet"; roundId: RoundId; amount: number }
  | { type: "cash_out"; roundId: RoundId };
