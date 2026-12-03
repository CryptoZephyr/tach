import { useEffect, useState } from "react";
import { Landing } from "./pages/Landing";
import { Listings } from "./pages/Listings";
import { Listing } from "./pages/Listing";
import { Owner } from "./pages/Owner";
import { Seller } from "./pages/Seller";
import { Mark } from "./Mark";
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
  else page = <Landing />;
  return (
    <>
    <div className="wrap">
      <header className="top">
        <a className="brand" href="#/"><Mark /> <span>Tach</span></a>
        <nav aria-label="Main">
          <a href="#/listings" aria-current={path.startsWith("/listing") ? "page" : undefined}>Calls</a>
          <a href="#/app" aria-current={cur("/app")}>Dashboard</a>
          <a href="#/sell" aria-current={cur("/sell")}>For sellers</a>
          <a className="btn primary nav-cta" href="#/listings">Browse calls</a>
        </nav>
      </header>
      <main>{page}</main>
    </div>
      <footer className="hero-footer">
        <div className="wrap">
          <div className="foot-hero">
            <h2>Every call has a clock.</h2>
            <p>Buy guaranteed calls for your agents, or back your own with a bond.</p>
            <div className="row-actions"><a className="btn light lg" href="#/listings">Browse guaranteed calls</a><a className="btn ghost lg" href="#/sell">Sell a call</a></div>
          </div>
          <div className="foot-cols">
            <div><div className="label">Product</div><a href="#/listings">Calls</a><a href="#/app">Dashboard</a><a href="#/sell">For sellers</a></div>
            <div><div className="label">Learn</div><a href="#/">How it works</a><a href="#/listing/lumen">What is not guaranteed</a></div>
            <div><div className="label">Proof</div><Ex kind="address" id={FACTORY}>Factory contract</Ex><Ex kind="address" id={TOKEN}>tUSD8 token</Ex><Ex kind="address" id={GATEWAY_WALLET}>Gateway wallet</Ex></div>
          </div>
          <div className="foot-base"><Mark onDark /><span>Tach. Aevum testnet, test tokens only.</span><span>Timing and promised fields are guaranteed. Answer quality is not.</span></div>
        </div>
      </footer>
    </>
  );
}