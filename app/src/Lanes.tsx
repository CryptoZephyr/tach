import { LISTINGS } from "./config";
import { blocksToSeconds, loadTickets, readTerms, short, tusd } from "./chain";
import { Ex, useAsync } from "./ui";

// One call, two endings. Uses real settled Atlas tickets when it can find them, and says so.
const atlas = LISTINGS[0];

export function Lanes() {
  const d = useAsync(async () => {
    const [terms, tickets] = await Promise.all([readTerms(atlas.address), loadTickets(atlas, { window: 12000, limit: 40 }).catch(() => [])]);
    const good = tickets.find((t) => t.state === "collected" && t.deliveredAt != null && t.deliveredAt <= t.promise);
    const bad = tickets.find((t) => t.state === "refunded");
    return { terms, good, bad };
  }, []);
  const terms = d.data?.terms;
  const price = terms ? tusd(terms.price) : "0.001";
  const comp = terms ? tusd((terms.price * BigInt(terms.compBps)) / 10000n) : "0.001";
  const promiseS = terms ? blocksToSeconds(terms.promise) : 10;
  const goodS = d.data?.good?.deliveredAt != null ? blocksToSeconds(d.data.good.deliveredAt) : 4;
  const max = promiseS * 1.6;
  const dl = (promiseS / max) * 100;
  const realGood = !!d.data?.good, realBad = !!d.data?.bad;

  return (
    <div className="lanes">
      <p className="lanes-setup">You pay <b>{price} tUSD8</b> for one Atlas call. The seller promised an answer in <b>{promiseS} seconds</b>. Your payment sits in escrow while the clock runs.</p>
      <div className="lane-grid">
        <article className="lane good">
          <div className="lane-tag">Ending 1 / On time</div>
          <div className="track" style={{ ["--dl" as string]: `${dl}%`, ["--w" as string]: `${(goodS / max) * 100}%` }}>
            <i className="fill" /><b className="mark" /><span className="mk-d">promise {promiseS} s</span>
          </div>
          <h3>Answer in {goodS} s. The seller is paid.</h3>
          <p>The seller proves the delivery on the chain, and the escrow releases to them. You got what you paid for.</p>
          <div className="lane-money"><span>You pay</span><b>{price}</b><span>Seller gets</span><b>{terms ? tusd(terms.price - (terms.price * BigInt(terms.feeBps)) / 10000n) : "0.00097"}</b></div>
          <div className="lane-src">{realGood ? <>Real call, ticket <Ex kind="address" id={atlas.address}>{short(d.data!.good!.id, 8, 4)}</Ex></> : "Illustration with Atlas terms"}</div>
        </article>
        <article className="lane bad">
          <div className="lane-tag">Ending 2 / Late</div>
          <div className="track" style={{ ["--dl" as string]: `${dl}%`, ["--w" as string]: "100%" }}>
            <i className="fill" /><b className="mark" /><span className="mk-d">promise {promiseS} s</span>
          </div>
          <h3>No valid answer in {promiseS} s. You get paid.</h3>
          <p>The seller cannot prove an on-time delivery, so the contract refunds you and adds compensation from their bond. Nobody files a claim.</p>
          <div className="lane-money"><span>You pay</span><b>{price}</b><span>You get back</span><b>{tusd((terms?.price ?? 1000n) + (terms ? (terms.price * BigInt(terms.compBps)) / 10000n : 1000n))}</b></div>
          <div className="lane-src">{realBad ? <>Real refund, ticket <Ex kind="address" id={atlas.address}>{short(d.data!.bad!.id, 8, 4)}</Ex> / extra {comp} from the bond</> : `Illustration with Atlas terms / extra ${comp} from the bond`}</div>
        </article>
      </div>
    </div>
  );
}
