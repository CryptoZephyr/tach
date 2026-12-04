import { useEffect, useState } from "react";
import { Landing } from "./pages/Landing";
import { Listings } from "./pages/Listings";
import { Listing } from "./pages/Listing";
import { Owner } from "./pages/Owner";
import { Seller } from "./pages/Seller";
import { Start } from "./pages/Start";
import { Live } from "./pages/Live";
import { Mark } from "./Mark";
import { WalletChip } from "./WalletChip";
import { Ex } from "./ui";
import { wakeGateway } from "./chain";
import { FACTORY, GATEWAY_WALLET, TOKEN } from "./config";

const route = () => (location.hash.replace(/^#/, "") || "/");

export function App() {
  const [path, setPath] = useState(route());
  useEffect(() => { void wakeGateway(); }, []);
  useEffect(() => { const f = () => { setPath(route()); window.scrollTo(0, 0); }; addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  const seg = path.split("/").filter(Boolean);
  const cur = (p: string) => (path === p || (p !== "/" && path.startsWith(p)) ? "page" : undefined);
  let page;
  if (seg[0] === "listing" && seg[1]) page = <Listing id={seg[1]} />;
  else if (seg[0] === "listings") page = <Listings />;
  else if (seg[0] === "app") page = <Owner />;
  else if (seg[0] === "sell") page = <Seller />;
  else if (seg[0] === "start") page = <Start />;
  else if (seg[0] === "live") page = <Live />;
  else page = <Landing />;
  return (
    <>
    <div className="wrap">
      <header className="top">
        <a className="brand" href="#/"><Mark /> <span>Tach</span></a>
        <nav aria-label="Main">
          <a href="#/listings" aria-current={path.startsWith("/listing") ? "page" : undefined}>Calls</a>
          <a href="#/live" aria-current={cur("/live")}>Live</a>
          <a href="#/app" aria-current={cur("/app")}>My agents</a>
          <a href="#/sell" aria-current={cur("/sell")}>Sell</a>
          {seg[0] !== "start" && <a className="btn primary go nav-cta" href="#/start">Start here</a>}
        </nav>
        <WalletChip />
      </header>
      <main>{page}</main>
    </div>
      <footer className="hero-footer">
        <div className="wrap">
          {seg[0] !== "start" && seg[0] !== "listing" && <div className="foot-hero">
            <h2>Make one call. Watch the clock.</h2>
            <p>It takes about three minutes, and a refund needs no paperwork.</p>
            <div className="row-actions"><a className="btn light go lg" href="#/start">Start here</a><a className="btn ghost lg" href="#/sell">Sell a call</a></div>
          </div>}
          <div className="foot-cols">
            <div><div className="label">Product</div><a href="#/start">Start here</a><a href="#/listings">Calls</a><a href="#/live">Live numbers</a><a href="#/app">My agents</a><a href="#/sell">Sell a call</a></div>
            <div><div className="label">Learn</div><a href="#/">How it works</a><a href="#/listing/lumen">What is not guaranteed</a></div>
            <div><div className="label">Proof</div><Ex kind="address" id={FACTORY}>Factory contract</Ex><Ex kind="address" id={TOKEN}>tUSD8 token</Ex><Ex kind="address" id={GATEWAY_WALLET}>Gateway wallet</Ex></div>
          </div>
          <div className="foot-base"><Mark onDark /><span>Tach. Aevum testnet, test tokens only.</span><span>Timing and promised fields are guaranteed. Answer quality is not.</span></div>
        </div>
      </footer>
    </>
  );
}