import { useCallback, useEffect, useMemo, useState } from "react";
import { isAddress, parseAbi, parseUnits, type Address } from "viem";
import { useWallet } from "../wallet";
import { LISTINGS, TOKEN } from "../config";
import { erc20Abi, findVaults, loadTickets, pub, sessionAgents, tusd, vaultAbi, type TicketView } from "../chain";
import { VAULT_BYTECODE } from "../vaultBytecode";
import { Ex, Note, Status, CallRow, useHead } from "../ui";
import { ConnectGate } from "./Gate";

type Sess = { agent: Address; active: boolean; perCall: bigint; daily: bigint; expiresAt: number; remaining: bigint; allowed: string[] };
const key = (a: Address) => `tach.vault.${a.toLowerCase()}`;
const load = (a: Address): { vault?: Address; from?: number; agents: Address[] } => { try { return JSON.parse(localStorage.getItem(key(a)) ?? "") ?? { agents: [] }; } catch { return { agents: [] }; } };
const save = (a: Address, v: object) => { try { localStorage.setItem(key(a), JSON.stringify(v)); } catch { /* storage can be blocked */ } };

export function Owner() {
  const w = useWallet();
  const head = useHead();
  const [store, setStore] = useState<{ vault?: Address; from?: number; agents: Address[] }>({ agents: [] });
  const [busy, setBusy] = useState<string | null>(null);
  const [bal, setBal] = useState<bigint>(0n);
  const [sessions, setSessions] = useState<Sess[]>([]);
  const [tickets, setTickets] = useState<TicketView[]>([]);
  const [paste, setPaste] = useState("");
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((n) => n + 1);

  const [looking, setLooking] = useState(false);
  const [win, setWin] = useState(4000);
  useEffect(() => {
    if (!w.account) return;
    const saved = load(w.account);
    setStore(saved);
    if (saved.vault) return;
    // Nothing stored in this browser. Look for a vault this wallet deployed, using its own transaction history.
    let live = true; setLooking(true);
    findVaults(w.account).then((v) => { if (live && v[0]) { const n = { vault: v[0].vault, from: v[0].block, agents: [] as Address[] }; setStore(n); save(w.account!, n); } }).finally(() => live && setLooking(false));
    return () => { live = false; };
  }, [w.account]);
  const persist = (v: { vault?: Address; from?: number; agents: Address[] }) => { setStore(v); if (w.account) save(w.account, v); };
  const vault = store.vault;

  // read the vault: balance, sessions, tickets
  useEffect(() => {
    if (!vault) return;
    let live = true;
    (async () => {
      const h = head ?? Number(await pub.getBlockNumber());
      const [b, logged] = await Promise.all([
        pub.readContract({ address: TOKEN, abi: erc20Abi, functionName: "balanceOf", args: [vault] }),
        sessionAgents(vault, store.from ?? h - 30000, h).catch(() => [] as Address[]),
      ]);
      const agents = [...new Set([...store.agents, ...logged])];
      const rows: Sess[] = await Promise.all(agents.map(async (agent) => {
        const [s, rem, ...al] = await Promise.all([
          pub.readContract({ address: vault, abi: vaultAbi, functionName: "sessions", args: [agent] }),
          pub.readContract({ address: vault, abi: vaultAbi, functionName: "remainingToday", args: [agent] }),
          ...LISTINGS.map((l) => pub.readContract({ address: vault, abi: vaultAbi, functionName: "allowed", args: [agent, l.address] })),
        ]);
        return { agent, active: s[0], perCall: s[1], daily: s[2], expiresAt: Number(s[3]), remaining: rem as bigint, allowed: LISTINGS.filter((_, i) => al[i]).map((l) => l.name) };
      }));
      const t = agents.length ? (await Promise.all(LISTINGS.map((l) => loadTickets(l, { agents, limit: 30, window: win }).catch(() => [])))).flat().sort((a, b) => b.originBlock - a.originBlock) : [];
      if (live) { setBal(b as bigint); setSessions(rows); setTickets(t); }
    })().catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault, tick, store.agents.length, win]);

  const act = useCallback(async (name: string, fn: () => Promise<void>) => { setBusy(name); try { await fn(); refresh(); } catch { /* shown by wallet error */ } finally { setBusy(null); } }, []);

  const createVault = () => act("create", async () => {
    const hash = await w.send(() => w.client!.deployContract({ abi: parseAbi(["constructor(address token_)"]), bytecode: VAULT_BYTECODE, args: [TOKEN], account: w.account!, chain: w.client!.chain } as any));
    const rc = await pub.getTransactionReceipt({ hash });
    persist({ vault: rc.contractAddress as Address, from: Number(rc.blockNumber), agents: [] });
  });
  const ensureAllowance = async (spender: Address, amount: bigint) => {
    const cur = await pub.readContract({ address: TOKEN, abi: erc20Abi, functionName: "allowance", args: [w.account!, spender] });
    if (cur < amount) await w.send(() => w.client!.writeContract({ address: TOKEN, abi: erc20Abi, functionName: "approve", args: [spender, amount], account: w.account!, chain: w.client!.chain }));
  };

  const totals = useMemo(() => {
    let spent = 0n, back = 0n, comp = 0n;
    for (const t of tickets) { if (t.state === "refunded") { back += t.price; comp += t.compensation; } else spent += t.price; }
    return { spent, back, comp };
  }, [tickets]);

  const live = sessions.some((x) => x.active && x.expiresAt * 1000 > Date.now());
  const steps: Step[] = [
    { label: "Connect your wallet", done: !!w.account, hint: "Use the button below.", target: "top" },
    { label: "Create an agent budget", done: !!vault, hint: "One transaction. Only you can move the money in it.", target: "vault" },
    { label: "Add tUSD8", done: bal > 0n, hint: "Deposit a little tUSD8 for your agent to spend.", target: "vault" },
    { label: "Let an agent spend", done: live, hint: "Give one agent a cap per call and per day.", target: "agents" },
    { label: "Watch its first call", done: tickets.length > 0, hint: "Your agent buys a call and it appears in the feed.", target: "feed" },
  ];
  return (
    <>
      <section className="hero" style={{ gridTemplateColumns: "1fr" }}>
        <div><span className="eyebrow">My agents</span><h1>Give your agent an allowance.</h1>
          <p className="lede" style={{ marginTop: 12 }}>Your AI agent needs money to buy calls. Here you put tUSD8 in a budget only you control, then let each agent spend a little of it. You pick the limit per call and per day, and you can switch an agent off at any time.</p>
          <Checklist steps={steps} /></div>
      </section>
      <ConnectGate w={w}>
        {!vault ? (
          <section className="block" id="vault"><span className="label">1. Your agent budget</span>
            <div className="stack">
              {looking ? <p className="warm">Looking for your agent budget...</p> : <p>You have no agent budget yet. It is a small contract that holds the tUSD8 your agents may spend. Creating it takes one transaction. Only you can move the money in it.</p>}
              <div className="row-actions"><button className="btn primary" disabled={!!busy} onClick={createVault}>{busy === "create" ? "Creating..." : "Create an agent budget"}</button></div>
              <label className="fld">Or use a budget you already own
                <input type="text" placeholder="0x..." value={paste} onChange={(e) => setPaste(e.target.value.trim())} /></label>
              <div className="row-actions"><button className="btn" disabled={!isAddress(paste)} onClick={() => act("use", async () => {
                const owner = await pub.readContract({ address: paste as Address, abi: vaultAbi, functionName: "owner" });
                if (owner.toLowerCase() !== w.account!.toLowerCase()) throw new Error("That budget belongs to another wallet");
                persist({ vault: paste as Address, agents: [] });
              })}>Use this budget</button></div>
            </div>
          </section>
        ) : (
          <>
            <section className="block" id="vault"><span className="label">1. Your agent budget</span>
              <div className="grid two">
                <div className="plate"><dl className="kv mono"><dt>Budget address</dt><dd><Ex kind="address" id={vault} /></dd><dt>Balance</dt><dd>{tusd(bal)} tUSD8</dd></dl>
                  <div className="chain"><b>chain</b> block {head ?? "..."}</div></div>
                <MoveMoney busy={busy} onDeposit={(v) => act("dep", async () => { await ensureAllowance(vault, v); await w.send(() => w.client!.writeContract({ address: vault, abi: vaultAbi, functionName: "deposit", args: [v], account: w.account!, chain: w.client!.chain })); })}
                  onWithdraw={(v) => act("wd", async () => { await w.send(() => w.client!.writeContract({ address: vault, abi: vaultAbi, functionName: "withdraw", args: [v], account: w.account!, chain: w.client!.chain })); })} />
              </div>
            </section>

            <section className="block" id="agents"><span className="label">2. Who can spend it</span>
              <div className="grid two">
                <div className="stack">{sessions.length === 0 && <Note>No agent has an allowance yet. Add one on the right.</Note>}
                  {sessions.map((s) => {
                    const expired = s.expiresAt * 1000 < Date.now();
                    return (
                      <div className="plate" key={s.agent}>
                        <div className="plate-head">{!s.active ? <Status kind="refunded">Revoked</Status> : expired ? <Status kind="late">Expired</Status> : <Status kind="on-time">Active</Status>}<span className="mono muted"><Ex kind="address" id={s.agent} /></span></div>
                        <dl className="kv mono"><dt>Per call cap</dt><dd>{tusd(s.perCall)} tUSD8</dd><dt>Daily cap</dt><dd>{tusd(s.daily)} tUSD8</dd><dt>Left today</dt><dd>{tusd(s.remaining)} tUSD8</dd>
                          <dt>Expires</dt><dd>{new Date(s.expiresAt * 1000).toLocaleString()}</dd><dt>Allowed</dt><dd>{s.allowed.join(", ") || "none"}</dd></dl>
                        {s.active && <div className="row-actions"><button className="btn" disabled={!!busy} onClick={() => { if (confirm("Revoke this key? It can draw nothing more until you set a new session.")) act("rev", async () => { await w.send(() => w.client!.writeContract({ address: vault, abi: vaultAbi, functionName: "revoke", args: [s.agent], account: w.account!, chain: w.client!.chain })); }); }}>Revoke now</button></div>}
                      </div>
                    );
                  })}</div>
                <SessionForm busy={busy} onSubmit={(f) => act("sess", async () => {
                  await w.send(() => w.client!.writeContract({ address: vault, abi: vaultAbi, functionName: "setSession", args: [f.agent, f.perCall, f.daily, BigInt(Math.floor(Date.now() / 1000) + f.hours * 3600)], account: w.account!, chain: w.client!.chain }));
                  for (const l of LISTINGS) {
                    const want = f.listings.includes(l.id);
                    const now = await pub.readContract({ address: vault, abi: vaultAbi, functionName: "allowed", args: [f.agent, l.address] });
                    if (want !== now) await w.send(() => w.client!.writeContract({ address: vault, abi: vaultAbi, functionName: "setAllowed", args: [f.agent, l.address, want], account: w.account!, chain: w.client!.chain }));
                  }
                  persist({ ...store, agents: [...new Set([...store.agents, f.agent])] });
                })} />
              </div>
            </section>

            <section className="block"><span className="label">3. What it has spent</span>
              <div className="grid three">
                <div><div className="big">{tusd(totals.spent)}</div><div className="label">Spent, tUSD8</div></div>
                <div><div className="big">{tusd(totals.back)}</div><div className="label">Refunded, tUSD8</div></div>
                <div><div className="big">{tusd(totals.comp)}</div><div className="label">Compensation earned, tUSD8</div></div>
              </div>
              <p className="small muted" style={{ marginTop: 12 }}>Counted from your agents' calls in the last {win} blocks. Each figure comes from chain data.</p>
            </section>

            <section className="block" id="feed" style={{ borderBottom: 0 }}><span className="label">4. Calls your agents made</span>
              {tickets.length === 0 ? <Note>No calls from your agents in the last {win} blocks, about {Math.round(win / 60)} minutes.</Note> : <div className="stack">{tickets.map((t) => <CallRow key={t.id} t={t} />)}</div>}
              {win < 40000 && <div className="row-actions" style={{ marginTop: 16 }}><button className="btn" onClick={() => setWin((n) => n + 4000)}>Look further back</button></div>}
            </section>
          </>
        )}
      </ConnectGate>
    </>
  );
}

function MoveMoney({ busy, onDeposit, onWithdraw }: { busy: string | null; onDeposit: (v: bigint) => void; onWithdraw: (v: bigint) => void }) {
  const [v, setV] = useState("1");
  const ok = /^\d+(\.\d{1,6})?$/.test(v) && Number(v) > 0;
  return (
    <form className="f" onSubmit={(e) => e.preventDefault()}>
      <label className="fld">Amount, tUSD8<input type="text" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} /></label>
      <div className="row-actions">
        <button className="btn primary" disabled={!ok || !!busy} onClick={() => onDeposit(parseUnits(v, 6))}>{busy === "dep" ? "Depositing..." : "Deposit"}</button>
        <button className="btn" disabled={!ok || !!busy} onClick={() => onWithdraw(parseUnits(v, 6))}>{busy === "wd" ? "Withdrawing..." : "Withdraw"}</button>
      </div>
    </form>
  );
}

function SessionForm({ busy, onSubmit }: { busy: string | null; onSubmit: (f: { agent: Address; perCall: bigint; daily: bigint; hours: number; listings: string[] }) => void }) {
  const [agent, setAgent] = useState(""); const [per, setPer] = useState("0.01"); const [day, setDay] = useState("0.1"); const [hours, setHours] = useState("24");
  const [sel, setSel] = useState<string[]>(["atlas"]);
  const ok = isAddress(agent) && Number(per) > 0 && Number(day) >= Number(per) && Number(hours) > 0 && sel.length > 0;
  return (
    <form className="f" onSubmit={(e) => e.preventDefault()}>
      <h3>Give an agent an allowance</h3>
      <label className="fld">Agent wallet address<input type="text" placeholder="0x..." value={agent} onChange={(e) => setAgent(e.target.value.trim())} /></label>
      <label className="fld">Per call cap, tUSD8<input type="text" inputMode="decimal" value={per} onChange={(e) => setPer(e.target.value)} /></label>
      <label className="fld">Daily cap, tUSD8<input type="text" inputMode="decimal" value={day} onChange={(e) => setDay(e.target.value)} /></label>
      <label className="fld">Expires in, hours<input type="text" inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value)} /></label>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="label">Allowed listings</legend>
        {LISTINGS.map((l) => <label className="check" key={l.id}><input type="checkbox" checked={sel.includes(l.id)} onChange={(e) => setSel(e.target.checked ? [...sel, l.id] : sel.filter((x) => x !== l.id))} />{l.name}</label>)}
      </fieldset>
      <div className="row-actions"><button className="btn primary" disabled={!ok || !!busy} onClick={() => onSubmit({ agent: agent as Address, perCall: parseUnits(per, 6), daily: parseUnits(day, 6), hours: Number(hours), listings: sel })}>{busy === "sess" ? "Saving..." : "Save session"}</button></div>
      <Note>Saving sends one transaction for the session and one for each listing whose permission changes.</Note>
    </form>
  );
}

type Step = { label: string; done: boolean; hint: string; target: string };
function Checklist({ steps }: { steps: Step[] }) {
  const next = steps.findIndex((x) => !x.done);
  const go = (id: string) => (id === "top" ? window.scrollTo({ top: 0, behavior: "smooth" }) : document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }));
  return (
    <div className="checklist" aria-label="Setup progress">
      <ol className="mini-steps">
        {steps.map((x, i) => <li key={x.label} className={x.done ? "done" : i === next ? "next" : ""} aria-current={i === next ? "step" : undefined}>{x.done ? "Done: " : ""}{x.label}</li>)}
      </ol>
      {next >= 0 ? <div className="row-actions"><button className="btn primary" onClick={() => go(steps[next].target)}>Next: {steps[next].label}</button><span className="small muted">{steps[next].hint}</span></div>
        : <p className="small muted">Everything is set up. Your agent's calls appear in the feed below.</p>}
    </div>
  );
}
