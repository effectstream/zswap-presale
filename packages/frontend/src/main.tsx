import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { PresaleClientProvider } from "./client/context";
import { WalletProvider } from "./client/WalletContext";
import "./styles.css";

const container = document.getElementById("root");
if (!container) throw new Error("Root element #root not found");

createRoot(container).render(
  <React.StrictMode>
    <PresaleClientProvider>
      <WalletProvider>
        <App />
      </WalletProvider>
    </PresaleClientProvider>
  </React.StrictMode>,
);
