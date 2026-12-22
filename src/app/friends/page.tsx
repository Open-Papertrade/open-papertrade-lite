"use client";

import { useState, useEffect, useCallback, useRef, type FormEvent } from "react";
import { Users, UserCheck, UserPlus, X, Loader2, Send, Copy } from "lucide-react";
import Sidebar from "@/components/Sidebar";
import PageHeader from "@/components/PageHeader";
import InfiniteFundsLink from "@/components/InfiniteFundsLink";
import { useToast } from "@/components/Toast";
import { userAPI, type FriendInfo, type Transfer } from "@/lib/api";
import { usePortfolio } from "@/context/PortfolioContext";
import { CURRENCY_SYMBOLS, formatCurrency, formatDate, formatPercent, formatWinRate, signTone } from "@/lib/utils";

// One row per person: the avatar and name hold the first line; on a phone the stats and
// actions wrap underneath instead of pushing the row sideways.
const ROW = "list-row flex-wrap gap-x-4 gap-y-2 px-5 py-3.5";

/** An amount in its own currency, with no conversion. */
const money = (value: number, code: string) => formatCurrency(value, false, { currency: code, convertFromUSD: false });

function Avatar({ item }: { item: FriendInfo }) {
  return (
    <span className="avatar w-10 h-10 shrink-0" aria-hidden="true">
      {item.initials}
    </span>
  );
}

function Name({ item }: { item: FriendInfo }) {
  return (
    <div className="flex-1 min-w-[10rem]">
      <p className="text-sm font-medium text-ink truncate">{item.name}</p>
      <p className="text-xs text-muted truncate">@{item.username}</p>
    </div>
  );
}

export default function FriendsPage() {
  const { user, buyingPower, currency, refreshUserData } = usePortfolio();
  const toast = useToast();

  const [friends, setFriends] = useState<FriendInfo[]>([]);
  const [incoming, setIncoming] = useState<FriendInfo[]>([]);
  const [outgoing, setOutgoing] = useState<FriendInfo[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [newFriend, setNewFriend] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const [sendTo, setSendTo] = useState<FriendInfo | null>(null);
  const [amount, setAmount] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const amountInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const [list, moves] = await Promise.all([userAPI.getFriends(), userAPI.getTransfers()]);
      setFriends(list.friends);
      setIncoming(list.pendingIncoming);
      setOutgoing(list.pendingOutgoing);
      setTransfers(moves);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Your friends couldn't be loaded.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // The send dialog closes on Escape (unless a transfer is under way) and starts in its amount field.
  useEffect(() => {
    if (!sendTo) return;
    amountInput.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !sending) setSendTo(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [sendTo, sending]);

  const act = async (id: string, work: () => Promise<unknown>, failure: string) => {
    setBusy(id);
    try {
      await work();
      await load();
    } catch (err) {
      toast.error(failure, err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(null);
    }
  };

  const addFriend = async (e: FormEvent) => {
    e.preventDefault();
    const username = newFriend.trim().replace(/^@/, "");
    if (!username) {
      setAddError("Enter their username.");
      return;
    }
    setAdding(true);
    setAddError(null);
    try {
      const result = await userAPI.sendFriendRequest(username);
      setNewFriend("");
      if (result.status === "accepted") {
        toast.success(`You and @${username.toLowerCase()} are now friends`);
      } else {
        toast.success(`Request sent to @${username.toLowerCase()}`, "They'll see it on their Friends page.");
      }
      await load();
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "The request couldn't be sent.");
    } finally {
      setAdding(false);
    }
  };

  const copyUsername = async () => {
    try {
      await navigator.clipboard.writeText(user.username);
      toast.success("Username copied");
    } catch {
      toast.info(`Your username is @${user.username}`);
    }
  };

  const openSend = (friend: FriendInfo) => {
    setSendTo(friend);
    setAmount("");
    setSendError(null);
  };

  const sendMoney = async (e: FormEvent) => {
    e.preventDefault();
    if (!sendTo) return;
    const value = Number(amount.trim().replace(/,/g, ""));
    if (!amount.trim() || !Number.isFinite(value) || value <= 0) {
      setSendError("Enter an amount more than zero.");
      return;
    }
    if (value > buyingPower) {
      setSendError(`You have ${money(buyingPower, currency)} to send.`);
      return;
    }
    setSending(true);
    setSendError(null);
    try {
      const { transfer } = await userAPI.transferFunds(sendTo.username, value);
      const sent = money(transfer.senderDisplayAmount, transfer.senderCurrency);
      const got = money(transfer.recipientDisplayAmount, transfer.recipientCurrency);
      toast.success(
        `Sent ${sent} to ${sendTo.name}`,
        transfer.senderCurrency !== transfer.recipientCurrency ? `They received ${got}.` : undefined,
      );
      setSendTo(null);
      await Promise.all([refreshUserData(), load()]);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "The money couldn't be sent.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="app-shell">
      <Sidebar />
      <main className="app-main">
        <PageHeader title="Friends" subtitle="Add friends, follow how they trade and send them money" />

        {/* Add a friend */}
        <section className="panel" aria-labelledby="friends-add">
          <div className="panel-head px-5">
            <h2 id="friends-add" className="panel-title">Add a friend</h2>
          </div>
          <form onSubmit={addFriend} noValidate className="p-5 flex flex-col gap-3">
            <label htmlFor="friend-username" className="field-label">Their username</label>
            <div className="flex flex-wrap gap-3">
              <input
                id="friend-username"
                value={newFriend}
                onChange={(e) => {
                  setNewFriend(e.target.value);
                  setAddError(null);
                }}
                placeholder="@username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                aria-invalid={addError ? true : undefined}
                aria-describedby={addError ? "friend-add-error" : "friend-add-hint"}
                className="field flex-1 min-w-48"
              />
              <button type="submit" disabled={adding} className="btn btn-primary max-sm:flex-1">
                {adding ? (
                  <Loader2 size={16} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                ) : (
                  <UserPlus size={16} aria-hidden="true" />
                )}
                Send request
              </button>
            </div>
            {addError ? (
              <p id="friend-add-error" role="alert" className="notice notice-error">{addError}</p>
            ) : (
              user.username && (
                <p id="friend-add-hint" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
                  <span>
                    Friends add you by your username, <span className="text-ink font-medium">@{user.username}</span>
                  </span>
                  <button type="button" onClick={copyUsername} className="btn btn-ghost btn-sm">
                    <Copy size={13} aria-hidden="true" />
                    Copy
                  </button>
                </p>
              )
            )}
          </form>
        </section>

        {isLoading && (
          <div className="flex items-center justify-center py-16" role="status" aria-label="Loading friends">
            <Loader2 aria-hidden="true" className="w-6 h-6 animate-spin motion-reduce:animate-none text-accent" />
          </div>
        )}

        {!isLoading && loadError && (
          <div className="notice notice-error flex-wrap justify-between gap-3" role="alert">
            <span>{loadError}</span>
            <button type="button" onClick={() => { setIsLoading(true); load(); }} className="btn btn-secondary btn-sm">
              Try again
            </button>
          </div>
        )}

        {!isLoading && !loadError && (
          <>
            {incoming.length > 0 && (
              <section className="panel" aria-labelledby="friends-incoming">
                <div className="panel-head justify-start gap-2 px-5">
                  <h2 id="friends-incoming" className="panel-title">Friend requests</h2>
                  <span className="tag tabular-nums">{incoming.length}</span>
                </div>
                {incoming.map((item) => (
                  <div key={item.friendshipId} className={ROW}>
                    <Avatar item={item} />
                    <Name item={item} />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => act(item.friendshipId, () => userAPI.respondFriendRequest(item.friendshipId, "accept"), "The request couldn't be accepted")}
                        disabled={busy === item.friendshipId}
                        className="btn btn-secondary btn-sm"
                      >
                        <UserCheck size={14} aria-hidden="true" />
                        Accept
                      </button>
                      <button
                        type="button"
                        onClick={() => act(item.friendshipId, () => userAPI.respondFriendRequest(item.friendshipId, "reject"), "The request couldn't be declined")}
                        disabled={busy === item.friendshipId}
                        aria-label={`Decline the request from ${item.name}`}
                        className="btn btn-ghost btn-icon hover:text-down"
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            )}

            {outgoing.length > 0 && (
              <section className="panel" aria-labelledby="friends-outgoing">
                <div className="panel-head justify-start gap-2 px-5">
                  <h2 id="friends-outgoing" className="panel-title">Sent requests</h2>
                  <span className="tag tabular-nums">{outgoing.length}</span>
                </div>
                {outgoing.map((item) => (
                  <div key={item.friendshipId} className={ROW}>
                    <Avatar item={item} />
                    <Name item={item} />
                    <button
                      type="button"
                      onClick={() => act(item.friendshipId, () => userAPI.removeFriend(item.friendshipId), "The request couldn't be withdrawn")}
                      disabled={busy === item.friendshipId}
                      aria-label={`Withdraw the request to ${item.name}`}
                      className="btn btn-ghost btn-sm hover:text-down"
                    >
                      Withdraw
                    </button>
                  </div>
                ))}
              </section>
            )}

            <section className="panel" aria-labelledby="friends-list">
              <div className="panel-head justify-start gap-2 px-5">
                <h2 id="friends-list" className="panel-title">Friends</h2>
                <span className="tag tabular-nums">{friends.length}</span>
              </div>
              {friends.length === 0 ? (
                <div className="empty">
                  <Users size={28} aria-hidden="true" className="text-muted mb-1" />
                  <span className="empty-title">No friends yet</span>
                  <span className="text-sm text-muted">Add one by their username, and share yours with them.</span>
                </div>
              ) : (
                friends.map((friend) => {
                  const ret = friend.portfolioReturn ?? 0;
                  return (
                    <div key={friend.friendshipId} className={ROW}>
                      <Avatar item={friend} />
                      <Name item={friend} />
                      <dl className="flex items-center gap-4 text-xs tabular-nums">
                        <div className="flex flex-col">
                          <dt className="text-muted">Return</dt>
                          <dd className={`font-medium ${signTone(ret)}`}>{formatPercent(ret)}</dd>
                        </div>
                        <div className="flex flex-col">
                          <dt className="text-muted">Trades</dt>
                          <dd className="text-ink-2">{friend.totalTrades ?? 0}</dd>
                        </div>
                        <div className="flex flex-col">
                          <dt className="text-muted">Win rate</dt>
                          <dd className="text-ink-2">{formatWinRate(friend.winRate, "No sells")}</dd>
                        </div>
                      </dl>
                      <div className="flex items-center gap-2 max-sm:w-full">
                        <button type="button" onClick={() => openSend(friend)} className="btn btn-secondary btn-sm max-sm:flex-1">
                          <Send size={13} aria-hidden="true" />
                          Send money
                        </button>
                        <button
                          type="button"
                          onClick={() => act(friend.friendshipId, () => userAPI.removeFriend(friend.friendshipId), "They couldn't be removed")}
                          disabled={busy === friend.friendshipId}
                          aria-label={`Remove ${friend.name} from your friends`}
                          className="btn btn-ghost btn-sm hover:text-down"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </section>

            {transfers.length > 0 && (
              <section className="panel" aria-labelledby="friends-transfers">
                <div className="panel-head px-5">
                  <h2 id="friends-transfers" className="panel-title">Money sent and received</h2>
                </div>
                <ul>
                  {transfers.map((t) => {
                    const out = t.fromUser === user.username;
                    return (
                      <li key={t.id} className="list-row justify-between gap-4 px-5 py-3">
                        <div className="min-w-0">
                          <p className="text-sm text-ink truncate">
                            {out ? `Sent to @${t.toUser}` : `Received from @${t.fromUser}`}
                          </p>
                          <p className="text-xs text-muted">{formatDate(new Date(t.createdAt))}</p>
                        </div>
                        <span className={`shrink-0 text-sm font-medium tabular-nums ${out ? "text-ink" : "up"}`}>
                          {out
                            ? `-${money(t.senderDisplayAmount, t.senderCurrency)}`
                            : `+${money(t.recipientDisplayAmount, t.recipientCurrency)}`}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </>
        )}
      </main>

      {sendTo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 scrim"
          onClick={(e) => {
            if (e.target === e.currentTarget && !sending) setSendTo(null);
          }}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="send-title" className="dialog w-full max-w-[400px] p-6">
            <div className="flex items-center justify-between gap-3 mb-4">
              <h2 id="send-title" className="text-base font-semibold text-ink">Send money to {sendTo.name}</h2>
              <button
                type="button"
                onClick={() => !sending && setSendTo(null)}
                aria-label="Close"
                className="btn btn-ghost btn-icon"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={sendMoney} noValidate className="flex flex-col gap-4">
              <div className="well p-3 flex flex-wrap items-end justify-between gap-2">
                <div className="flex flex-col gap-1">
                  <span className="label">Your buying power</span>
                  <span className="tabular-nums text-lg font-semibold text-ink">{money(buyingPower, currency)}</span>
                </div>
                <InfiniteFundsLink className="pb-1" />
              </div>
              <div>
                <label htmlFor="send-amount" className="field-label">Amount in {currency}</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted pointer-events-none" aria-hidden="true">
                    {CURRENCY_SYMBOLS[currency] || currency}
                  </span>
                  <input
                    ref={amountInput}
                    id="send-amount"
                    inputMode="decimal"
                    autoComplete="off"
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value);
                      setSendError(null);
                    }}
                    placeholder="0.00"
                    aria-invalid={sendError ? true : undefined}
                    aria-describedby={sendError ? "send-error" : undefined}
                    className="field tabular-nums pl-9"
                  />
                </div>
              </div>
              {sendError && (
                <p id="send-error" role="alert" className="notice notice-error">{sendError}</p>
              )}
              <p className="text-xs text-muted">
                {sendTo.name} gets it in their own currency at today&apos;s rate. Money you send can&apos;t be taken back.
              </p>
              <button type="submit" disabled={sending} className="btn btn-primary btn-block min-h-11">
                {sending ? (
                  <Loader2 size={16} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                ) : (
                  <Send size={15} aria-hidden="true" />
                )}
                Send money
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
