import { useState } from "react";
import { isAddress, parseUnits, type Address } from "viem";
import { useWallet } from "../wallet";
import { FACTORY, GATEWAY_WALLET, TOKEN, type ListingMeta } from "../config";
import { erc20Abi, factoryAbi, gatewayListings, guaranteeAbi, loadTickets, pub, readTerms, tusd, blocksToSeconds, type Terms, type TicketView } from "../chain";
import { BondBar, CallRow, Checklist, Ex, Note, Record, Status, useAsync, type Step } from "../ui";
import { Ruler } from "../Ruler";
import { ConnectGate } from "./Gate";

type Mine = { address: Address; terms: Terms; tickets: TicketView[] };

export function Seller() {
  const w = useWallet();
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const served = useAsync(() => gatewayListings(), []);
  const mine = useAsync<Mine[]>(async () => {
    if (!w.account) return [];
    const addrs = await pub.readContract({ address: FACTORY, abi: factoryAbi, functionName: "listingsOf", args: [w.account] });
    return Promise.all([...addrs].reverse().map(async (address) => {
      const meta: ListingMeta = { id: address, name: address, address, line: "", guarantee: [], notGuaranteed: "", input: "" };
      const [terms, tickets] = await Promise.all([readTerms(address), loadTickets(meta, { limit: 5, window: 3000 }).catch(() => [])]);
      return { address, terms, tickets };
    }));
  }, [w.account, tick]);
  const act = async (name: string, fn: () => Promise<void>) => { setBusy(name); try { await fn(); setTick((n) => n + 1); } catch { /* shown by wallet error */ } finally { setBusy(null); } };
  const approveIfNeeded = async (spender: Address, amount: bigint) => {
    const cur = await pub.readContract({ address: TOKEN, abi: erc20Abi, functionName: "allowance", args: [w.account!, spender] });
    if (cur < amount) await w.send(() => w.client!.writeContract({ address: TOKEN, abi: erc20Abi, functionName: "approve", args: [spender, amount], account: w.account!, chain: w.client!.chain }));
  };
  const call = (address: Address, fn: "addBond" | "withdrawBond" | "setPaused", args: any[]) =>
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
          {mine.loading && <p className="warm">Reading your listings from the chain.</p>}
          {mine.data && mine.data.length === 0 && <Note>This wallet has no listings yet. Create one below.</Note>}
          <div className="stack">
            {mine.data?.map((m) => (
              <div className="plate" key={m.address}>
                <div className="plate-head">{m.terms.paused ? <Status kind="late">Paused</Status> : <Status kind="on-time">Selling</Status>}<span className="mono muted"><Ex kind="address" id={m.address} /></span></div>
                {served.data && (served.data.has(m.address.toLowerCase()) ? <p className="small" style={{ margin: 0 }}>Served by the Tach gateway. Buyers can try it from the site.</p> : <Note>Not served by the Tach gateway yet. The listing is live on chain, but the hosted gateway only forwards calls for listings its operator registers. Run your own gateway at the address you set, or ask the operator to register it.</Note>)}
                <dl className="kv mono"><dt>Price</dt><dd>{tusd(m.terms.price)} tUSD8</dd><dt>Promise</dt><dd>{m.terms.promise} blocks</dd><dt>Compensation</dt><dd>{m.terms.compBps / 100}%</dd><dt>Fee</dt><dd>{m.terms.feeBps / 100}%</dd><dt>Gateway</dt><dd><Ex kind="address" id={m.terms.gateway} /></dd></dl>
                <BondBar terms={m.terms} />
                <Record terms={m.terms} />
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
        <Note>The gateway address is the key that stamps requests and deliveries. The default is the Tach demo gateway. Tach's hosted gateway only forwards calls for listings its operator has registered, so a new listing works on chain but is not served by the demo gateway until it is added. Run your own gateway or ask the operator.</Note>
      </form>
      <div className="stack">
        <h3>What buyers will see</h3>
        <Ruler s={{ promise: p, settle: p + n(win), elapsed: 0, deliveredAt: null, refunded: false }} />
        <p>Delivered within <b>{p}</b> blocks (about {blocksToSeconds(p)} seconds) and you collect {price} tUSD8 less a {fee}% fee. Miss it and the buyer gets the price back plus {comp}% of the price from your bond. Your bond must cover that compensation for every open ticket.</p>
      </div>
    </div>
  );
}
