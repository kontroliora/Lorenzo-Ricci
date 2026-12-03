"use client";
// The card -> board "it moved" signal (owner, 03.12.2026). Деивид cancelled an order ("Отказва" -> "размисли"), the cancel was saved,
// but the card fell back to the "Резултат от обаждането" buttons in "За обаждане" until the next live refresh (5 s poll + a full page
// render, longer on the phone): it looked as if the cancel had not worked. Now a card that changed an order tells the board at once:
// the board shows the order under its new status immediately (only until the server's fresh copy of that order arrives, recognised
// by its updated_at) and asks the server for the fresh page right away.
import { createContext, useContext } from "react";

export type BoardMove = { id: number; status: string; seen: string | null };
/** moved([]) = "something changed, refresh now"; moved([{ id, status, seen }]) = also show these orders under `status` already. */
export const BoardMovesContext = createContext<(moves: BoardMove[]) => void>(() => {});
export const useBoardMoves = () => useContext(BoardMovesContext);

/** The status the board shows: the just-moved one while the order is still the copy the card acted on, else the server's. */
export function withMove<T extends { id: number; status: string; updated_at?: string | null }>(o: T, moves: Map<number, BoardMove>): T {
  const m = moves.get(o.id);
  return m && (o.updated_at ?? null) === m.seen && o.status !== m.status ? { ...o, status: m.status } : o;
}
