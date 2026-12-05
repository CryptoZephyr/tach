import { useState } from "react";
import { isAddress, parseUnits, type Address } from "viem";
import { useWallet } from "../wallet";
import { FACTORY, GATEWAY_WALLET, TOKEN, type ListingMeta } from "../config";
import { aevum } from "../config";
import { erc20Abi, factoryAbi, fetchCatalog, gatewayListings, guaranteeAbi, loadTickets, postRegistration, pub, readTerms, registrationMessage, tusd, blocksToSeconds, type RegistrationTerms, type Terms, type TicketView } from "../chain";
import { BondBar, CallRow, Checklist, Ex, Note, Record, Status, useAsync, useHead, type Step } from "../ui";
import { Ruler } from "../Ruler";
import { ConnectGate } from "./Gate";

type Mine = { address: Address; terms: Terms; tickets: TicketView[] };

export function Seller() {
  const w = useWallet();
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const served = useAsync(() => gatewayListings(), [tick]);
  const catalog = useAsync(fetchCatalog, []);
  const mine = useAsync<Mine[]>(async () => {
    if (!w.account) return [];
    const addrs = await pub.readContract({ address: FACTORY, abi: factoryAbi, functionName: "listingsOf", args: [w.account] });
    return Promise.all([...addrs].reverse().map(async (address) => {
      const meta: ListingMeta = { id: address, name: address, address, line: "", guarantee: [], notGuaranteed: "", input: "" };
      const [terms, tickets] = await Promise.all([readTerms(address), loadTickets(meta, { limit: 5, window: 3000 }).catch(() => [])]);
      return { address, terms, tickets };
    }));
  }, [w.account, tick]);
  const act = async (name: string, fn: () => Promise<void>) => {
    setBusy(name); setFail(null);
    try { await fn(); setTick((n) => n + 1); }
    catch (e: any) { const m = String(e?.shortMessage ?? e?.message ?? ""); if (/rejected|denied/i.test(m)) setFail("You declined in your wallet. Nothing changed."); else if (name.startsWith("reg")) setFail(m || "Registration failed."); /* other wallet errors show in the banner */ }
    finally { setBusy(null); }
  };
  const approveIfNeeded = async (spender: Address, amount: bigint) => {
    const cur = await pub.readContract({ address: TOKEN, abi: erc20Abi, functionName: "allowance", args: [w.account!, spender] });
    if (cur < amount) await w.send(() => w.client!.writeContract({ address: TOKEN, abi: erc20Abi, functionName: "approve", args: [spender, amount], account: w.account!, chain: w.client!.chain }));
  };
  const call = (address: Address, fn: "addBond" | "withdrawBond" | "setPaused" | "setGateway" | "cancelGatewayChange" | "applyGateway", args: any[]) =>
    w.send(() => w.client!.writeContract({ address, abi: guaranteeAbi, functionName: fn, args, account: w.account!, chain: w.client!.chain } as any));

  const list = mine.data ?? [];
  const steps: Step[] = [
    { label: "Connect your wallet", done: !!w.account, hint: "Use the button below.", target: "top" },
    { label: "Create a listing", done: list.length > 0, hint: "Pick a price and a deadline.", target: "create" },
    { label: "Lock a bond", done: list.some((m) => m.terms.bond > 0n), hint: "The bond pays buyers when you miss a deadline.", target: "listings" },
    { label: "Get served by Tach", done: list.some((m) => served.data?.has(m.address.toLowerCase())), hint: "Tach's gateway has to list your service before buyers can reach it.", target: "listings" },
    { label: "Make your first sale", done: list.some((m) => m.terms.delivered + m.terms.refunded > 0), hint: "Share the link to your listing.", target: "listings" },
  ];
  return (
    <>
      <section className="hero" style={{ gridTemplateColumns: "1fr" }}>
        <div><span className="eyebrow">Sell a call</span><h1>Sell to AI agents with a money-back promise.</h1>
          <p className="lede" style={{ marginTop: 12 }}>You set a price and a deadline. Lock a bond that pays buyers if you are late. When you answer in time, the payment is released to you. Buyers choose you because a miss costs them nothing.</p>
          <Checklist steps={steps} /></div>
      </section>
      <ConnectGate w={w}>
        <section className="block" id="listings"><span className="label">1. Your listings</span>
          {fail && <Note problem>{fail}</Note>}
          {mine.loading && <p className="warm">Reading your listings from the chain.</p>}
          {mine.data && mine.data.length === 0 && <Note>This wallet has no listings yet. Create one below.</Note>}
          <div className="stack">
            {mine.data?.map((m) => (
              <div className="plate" key={m.address}>
                <div className="plate-head">{m.terms.paused ? <Status kind="late">Paused</Status> : <Status kind="on-time">Selling</Status>}<span className="mono muted"><Ex kind="address" id={m.address} /></span></div>
                {served.data && (served.data.has(m.address.toLowerCase()) ? <p className="small" style={{ margin: 0 }}>Served by the Tach gateway. Buyers can try it from the site.</p> : catalog.data?.registration.open && m.terms.gateway.toLowerCase() === catalog.data.registration.gateway?.toLowerCase()
                  ? <RegisterForm listing={m.address} busy={busy} onSign={(terms) => act("reg" + m.address, async () => {
                      const signature = await w.client!.signMessage({ account: w.account!, message: registrationMessage(aevum.id, terms) });
                      const r = await postRegistration(terms, signature);
                      if (!r.ok) throw new Error(r.error);
                    })} />
                  : <Note>Not served by the Tach gateway yet. This listing does not name the Tach gateway as its witness, or registration is off. Run your own gateway at the address you set.</Note>)}
                <dl className="kv mono"><dt>Price</dt><dd>{tusd(m.terms.price)} tUSD8</dd><dt>Promise</dt><dd>{m.terms.promise} blocks</dd><dt>Compensation</dt><dd>{m.terms.compBps / 100}%</dd><dt>Fee</dt><dd>{m.terms.feeBps / 100}%</dd><dt>Gateway</dt><dd><Ex kind="address" id={m.terms.gateway} /></dd></dl>
                <BondBar terms={m.terms} />
                <Record terms={m.terms} />
                <GatewayControls address={m.address} current={m.terms.gateway} busy={busy} send={(fn, args) => act(fn + m.address, async () => { await call(m.address, fn, args); })} />
                <BondForm busy={busy} free={m.terms.bond - m.terms.committed}
                  onAdd={(v) => act("add" + m.address, async () => { await approveIfNeeded(m.address, v); await call(m.address, "addBond", [v]); })}
                  onWithdraw={(v) => act("wd" + m.address, async () => { await call(m.address, "withdrawBond", [v]); })} />
                <div className="row-actions"><button className="btn" disabled={!!busy} onClick={() => act("pause" + m.address, async () => { await call(m.address, "setPaused", [!m.terms.paused]); })}>{m.terms.paused ? "Resume sales" : "Pause new sales"}</button></div>
                {m.tickets.length > 0 && <div className="stack">{m.tickets.map((t) => <CallRow key={t.id} t={t} />)}</div>}
              </div>
            ))}
          </div>
        </section>
        <section className="block" id="create" style={{ borderBottom: 0 }}><span className="label">2. Create a listing</span>
          <CreateForm busy={busy} onCreate={(p) => act("create", async () => {
            await w.send(() => w.client!.writeContract({ address: FACTORY, abi: factoryAbi, functionName: "createListing", args: [p], account: w.account!, chain: w.client!.chain }));
          })} />
        </section>
      </ConnectGate>
    </>
  );
}

function BondForm({ busy, free, onAdd, onWithdraw }: { busy: string | null; free: bigint; onAdd: (v: bigint) => void; onWithdraw: (v: bigint) => void }) {
  const [v, setV] = useState("0.1");
  const ok = /^\d+(\.\d{1,6})?$/.test(v) && Number(v) > 0;
  const tooMuch = ok && parseUnits(v, 6) > free;
  return (
    <form className="f" onSubmit={(e) => e.preventDefault()} style={{ maxWidth: 420 }}>
      <label className="fld">Bond amount, tUSD8<input type="text" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} /></label>
      <div className="row-actions">
        <button className="btn primary" disabled={!ok || !!busy} onClick={() => onAdd(parseUnits(v, 6))}>Add bond</button>
        <button className="btn" disabled={!ok || tooMuch || !!busy} onClick={() => onWithdraw(parseUnits(v, 6))}>Withdraw</button>
      </div>
      {tooMuch && <Note>You can withdraw at most {tusd(free)} tUSD8. The rest backs open tickets.</Note>}
    </form>
  );
}

function CreateForm({ busy, onCreate }: { busy: string | null; onCreate: (p: any) => void }) {
  const [gateway, setGateway] = useState<string>(GATEWAY_WALLET);
  const [price, setPrice] = useState("0.002"); const [promise, setPromise] = useState("10"); const [life, setLife] = useState("30"); const [win, setWin] = useState("30");
  const [comp, setComp] = useState("100"); const [fee, setFee] = useState("3");
  const n = (s: string) => Number(s);
  const ok = isAddress(gateway) && n(price) > 0 && n(promise) >= 1 && n(life) >= 1 && n(win) >= 1 && n(comp) >= 0 && n(comp) <= 100 && n(fee) >= 0 && n(fee) <= 10;
  const p = Math.min(Math.max(Math.floor(n(promise)) || 1, 1), 60);
  return (
    <div className="grid two">
      <form className="f" onSubmit={(e) => e.preventDefault()}>
                <label className="fld">Price per call, tUSD8<input type="text" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        <label className="fld">Deadline, in blocks<span className="small muted">About one block per second. 10 blocks is about 10 seconds.</span><input type="text" inputMode="numeric" value={promise} onChange={(e) => setPromise(e.target.value)} /></label>
        <details className="more"><summary>Advanced terms</summary><div className="stack" style={{ paddingTop: 8 }}>
        <label className="fld">Witness (gateway) address<span className="small muted">The key that stamps requests and deliveries. Leave the Tach default unless you run your own.</span><input type="text" value={gateway} onChange={(e) => setGateway(e.target.value.trim())} /></label>
        <label className="fld">Ticket lifetime, blocks<input type="text" inputMode="numeric" value={life} onChange={(e) => setLife(e.target.value)} /></label>
        <label className="fld">Collect window, blocks<input type="text" inputMode="numeric" value={win} onChange={(e) => setWin(e.target.value)} /></label>
        <label className="fld">Extra paid to a buyer on a miss, percent of price<input type="text" inputMode="decimal" value={comp} onChange={(e) => setComp(e.target.value)} /></label>
        <label className="fld">Fee Tach takes when you are paid, percent (max 10)<input type="text" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} /></label>
        </div></details>
        <div className="row-actions"><button className="btn primary" disabled={!ok || !!busy} onClick={() => onCreate({ gateway: gateway as Address, promiseBlocks: BigInt(Math.floor(n(promise))), ticketLifetime: BigInt(Math.floor(n(life))), collectWindow: BigInt(Math.floor(n(win))), price: parseUnits(price, 6), compensationBps: Math.round(n(comp) * 100), feeBps: Math.round(n(fee) * 100) })}>{busy === "create" ? "Creating..." : "Create listing"}</button></div>
        <Note>The gateway address is the key that stamps requests and deliveries. The default is the Tach demo gateway. Once the listing exists you can register it with the Tach gateway from the listing card above. You sign the terms with this wallet, and the gateway checks the signature against the listing's seller on chain.</Note>
      </form>
      <div className="stack">
        <h3>What buyers will see</h3>
        <Ruler s={{ promise: p, settle: p + n(win), elapsed: 0, deliveredAt: null, refunded: false }} />
        <p>Delivered within <b>{p}</b> blocks (about {blocksToSeconds(p)} seconds) and you collect {price} tUSD8 less a {fee}% fee. Miss it and the buyer gets the price back plus {comp}% of the price from your bond. Your bond must cover that compensation for every open ticket.</p>
      </div>
    </div>
  );
}

type Row = { field: string; kind: "txHash" | "pair" | "text"; maxLength: string };

function RegisterForm({ listing, busy, onSign }: { listing: Address; busy: string | null; onSign: (t: RegistrationTerms) => void }) {
  const [id, setId] = useState("");
  const [desc, setDesc] = useState("");
  const [url, setUrl] = useState("https://");
  const [rows, setRows] = useState<Row[]>([{ field: "prompt", kind: "text", maxLength: "500" }]);
  const [resp, setResp] = useState("reply");
  const [timeout, setTimeoutS] = useState("8");
  const fieldOk = (x: string) => /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(x);
  const respList = resp.split(",").map((x) => x.trim()).filter(Boolean);
  const ok = /^[a-z][a-z0-9-]{2,23}$/.test(id) && desc.trim().length >= 5 && desc.length <= 200 && /^https:\/\/[^/\s]+/.test(url)
    && rows.length > 0 && rows.every((r) => fieldOk(r.field) && (r.kind !== "text" || (Number(r.maxLength) >= 1 && Number(r.maxLength) <= 2000)))
    && respList.length > 0 && respList.every(fieldOk) && Number(timeout) >= 1 && Number(timeout) <= 20;
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <details className="more" open><summary>Get served by Tach</summary>
      <form className="f" onSubmit={(e) => e.preventDefault()} style={{ paddingTop: 8 }}>
        <p className="small muted" style={{ margin: 0 }}>Tell the gateway where your service is and what it takes and returns. You sign these terms with this wallet. The gateway forwards paid calls to your HTTPS address, so keep it public and fast.</p>
        <label className="fld">Short name<span className="small muted">Lowercase letters, digits and hyphens. It becomes the listing link.</span><input type="text" value={id} onChange={(e) => setId(e.target.value.toLowerCase())} placeholder="weather-now" /></label>
        <label className="fld">One-line description<input type="text" maxLength={200} value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
        <label className="fld">Your service address<span className="small muted">Tach sends a POST with the request fields as JSON and expects a JSON object back.</span><input type="text" value={url} onChange={(e) => setUrl(e.target.value.trim())} placeholder="https://api.example.com/answer" /></label>
        <div className="stack">
          <span className="small">What buyers send</span>
          {rows.map((r, i) => (
            <div className="row-actions" key={i} style={{ alignItems: "end" }}>
              <label className="fld" style={{ flex: 1 }}>Field<input type="text" value={r.field} onChange={(e) => set(i, { field: e.target.value })} /></label>
              <label className="fld">Kind<select value={r.kind} onChange={(e) => set(i, { kind: e.target.value as Row["kind"] })}><option value="text">Text</option><option value="pair">Currency pair</option><option value="txHash">Transaction hash</option></select></label>
              {r.kind === "text" && <label className="fld">Max length<input type="text" inputMode="numeric" value={r.maxLength} onChange={(e) => set(i, { maxLength: e.target.value })} /></label>}
              {rows.length > 1 && <button type="button" className="btn" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>Remove</button>}
            </div>
          ))}
          {rows.length < 5 && <div className="row-actions"><button type="button" className="btn" onClick={() => setRows((rs) => [...rs, { field: "", kind: "text", maxLength: "200" }])}>Add a field</button></div>}
        </div>
        <label className="fld">Fields your answer always carries<span className="small muted">Comma separated. A reply missing any of them counts as a miss and is refunded.</span><input type="text" value={resp} onChange={(e) => setResp(e.target.value)} /></label>
        <label className="fld">Give up after, seconds<input type="text" inputMode="numeric" value={timeout} onChange={(e) => setTimeoutS(e.target.value)} /></label>
        <div className="row-actions"><button className="btn primary" disabled={!ok || !!busy} onClick={() => onSign({
          listing, id, description: desc.trim(), sellerUrl: url, timeoutMs: Math.round(Number(timeout) * 1000), responseFields: respList,
          inputRules: rows.map((r) => (r.kind === "text" ? { field: r.field, kind: r.kind, maxLength: Number(r.maxLength) } : { field: r.field, kind: r.kind })),
        })}>{busy === "reg" + listing ? "Waiting for the gateway..." : "Sign and register"}</button></div>
        <Note>Registered listings get the generic check: the answer arrives in time and carries every field you named. Only Atlas also checks its answer against the chain. Buyers see your listing marked as registered by its seller.</Note>
      </form>
    </details>
  );
}

/// The witness key stamps every request and delivery, so changing it is slow on purpose. A change is queued, buys
/// pause while it waits, and anyone can apply it once the delay has passed. That gives open tickets time to settle.
function GatewayControls({ address, current, busy, send }: { address: Address; current: Address; busy: string | null; send: (fn: "setGateway" | "cancelGatewayChange" | "applyGateway", args: any[]) => void }) {
  const head = useHead();
  const [next, setNext] = useState("");
  const st = useAsync(async () => {
    const [pending, at, delay] = await Promise.all([
      pub.readContract({ address, abi: guaranteeAbi, functionName: "pendingGateway" }),
      pub.readContract({ address, abi: guaranteeAbi, functionName: "gatewayChangeAt" }),
      pub.readContract({ address, abi: guaranteeAbi, functionName: "gatewayDelay" }),
    ]);
    return { pending, at: Number(at), delay: Number(delay) };
  }, [address, busy]);
  if (!st.data) return null;
  const { pending, at, delay } = st.data;
  const queued = pending !== "0x0000000000000000000000000000000000000000";
  const left = head ? Math.max(at - head, 0) : null;
  return (
    <details className="more"><summary>Change the witness key</summary>
      <div className="stack" style={{ paddingTop: 8 }}>
        <p className="small muted" style={{ margin: 0 }}>The witness key stamps every request and delivery. Swapping it takes {delay} blocks (about {blocksToSeconds(delay)} seconds), the time the longest open ticket needs to settle. New buys pause while a change waits.</p>
        {queued ? (
          <>
            <Note>Change queued to <span className="mono">{pending}</span>. {left === null ? "" : left > 0 ? `It can be applied in ${left} blocks (about ${blocksToSeconds(left)} seconds).` : "The delay has passed. Anyone can apply it now."}</Note>
            <div className="row-actions">
              <button className="btn primary" disabled={!!busy || (left ?? 1) > 0} onClick={() => send("applyGateway", [])}>Apply the change</button>
              <button className="btn" disabled={!!busy} onClick={() => send("cancelGatewayChange", [])}>Cancel it</button>
            </div>
          </>
        ) : (
          <form className="f" onSubmit={(e) => e.preventDefault()}>
            <label className="fld">New witness address<span className="small muted">Now: <span className="mono">{current}</span></span><input type="text" value={next} onChange={(e) => setNext(e.target.value.trim())} placeholder="0x..." /></label>
            <div className="row-actions"><button className="btn" disabled={!isAddress(next) || !!busy} onClick={() => send("setGateway", [next as Address])}>Queue the change</button></div>
          </form>
        )}
      </div>
    </details>
  );
}
