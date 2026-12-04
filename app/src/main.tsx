import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./app.css";
import { App } from "./App";
import { WalletProvider } from "./wallet";
createRoot(document.getElementById("root")!).render(<WalletProvider><App /></WalletProvider>);
