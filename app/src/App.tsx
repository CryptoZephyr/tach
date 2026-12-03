import { useEffect, useState } from "react";
import { Landing } from "./pages/Landing";
import { Listing } from "./pages/Listing";
import { Owner } from "./pages/Owner";
import { Seller } from "./pages/Seller";
import { Mark } from "./Mark";
import { Ex } from "./ui";
import { FACTORY, GATEWAY_WALLET, TOKEN } from "./config";

const route = () => (location.hash.replace(/^#/, "") || "/");

export function App() {
  const [path, setPath] = useState(route());
  useEffect(() => { const f = () => { setPath(route()); window.scrollTo(0, 0); }; addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  const seg = path.split("/").filter(Boolean);
  const cur = (p: string) => (path === p || (p !== "/" && path.startsWith(p)) ? "page" : undefined);
  let page;
  if (seg[0] === "listing" && seg[1]) page = <Listing id={seg[1]} />;
  else if (seg[0] === "app") page = <Owner />;
  else if (seg[0] === "sell") page = <Seller />;
  else page = <Landing />;
  return (
    <div className="wrap">
      <header className="top">
        <a className="brand" href="#/"><Mark /> <span>Tach</span></a>
        <nav aria-label="Main">
          <a href="#/" aria-current={path === "/" ? "page" : undefined}>Overview</a>
          <a href="#/listing/atlas" aria-current={cur("/listing")}>Listings</a>
          <a href="#/app" aria-current={cur("/app")}>Owner app</a>
          <a href="#/sell" aria-current={cur("/sell")}>Sell</a>
        </nav>
      </header>
      <main>{page}</main>
      <footer>
        <p className="mono">Aevum testnet, chain 44005. Factory <Ex kind="address" id={FACTORY} />. tUSD8 <Ex kind="address" id={TOKEN} />. Gateway wallet <Ex kind="address" id={GATEWAY_WALLET} />.</p>
        <p>Tach guarantees timing and promised fields. It does not guarantee that an answer is correct.</p>
      </footer>
    </div>
  );
}
