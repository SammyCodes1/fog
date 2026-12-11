import { useDecryptPublicValues } from "@zama-fhe/react-sdk";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Address, Hex } from "viem";
import { sepolia } from "wagmi/chains";
import {
  useAccount,
  useConnect,
  useDisconnect,
  usePublicClient,
  useReadContract,
  useSwitchChain,
  useWriteContract,
} from "wagmi";
import { injected } from "wagmi/connectors";

import { fogAbi, underlyingAbi, wrapperAbi } from "./abi.ts";
import {
  CUSDT,
  FOG,
  MINT,
  SHIELD,
  STATUS,
  TAKE,
  UNDERLYING,
  formatCusdt,
  isHandle,
  mineCells,
  shortAddress,
} from "./config.ts";

const claimed = new Set<string>();
const COLUMNS = ["A", "B", "C", "D", "E", "F", "G", "H"] as const;

type Tab = "chart" | "wallet" | "raid";
type RaidView = readonly [
  Address,
  number,
  number,
  number,
  boolean,
  Hex,
  Hex,
  Hex,
  Hex,
  readonly number[],
];

function fogAddress(): Address {
  if (!FOG) throw new Error("Set VITE_FOG_ADDRESS after the Sepolia deploy.");
  return FOG;
}

function explain(error: unknown): string {
  if (error && typeof error === "object" && "shortMessage" in error) {
    return String(error.shortMessage);
  }
  if (error instanceof Error) return error.message;
  return "The transaction failed.";
}

function clearOf(values: Record<string, unknown>, handle: string): bigint {
  const found = Object.entries(values).find(([key]) => key.toLowerCase() === handle.toLowerCase());
  if (!found) throw new Error("The relayer did not return this ciphertext.");
  const value = found[1];
  if (typeof value === "boolean") return value ? 1n : 0n;
  return BigInt(value as bigint | number | string);
}

export default function App() {
  const { address, isConnected, chainId } = useAccount();
  const { connect } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: switching } = useSwitchChain();
  const publicClient = usePublicClient();
  const { writeContractAsync, isPending: writing } = useWriteContract();
  const decrypt = useDecryptPublicValues();
  const decryptRef = useRef(decrypt.mutateAsync);
  decryptRef.current = decrypt.mutateAsync;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [tab, setTab] = useState<Tab>("chart");
  const [armOpen, setArmOpen] = useState(false);
  const onSepolia = chainId === sepolia.id;

  const active = useReadContract({
    address: FOG ?? undefined,
    abi: fogAbi,
    functionName: "activeRaid",
    args: address ? [address] : undefined,
    query: { enabled: Boolean(FOG && address && onSepolia), refetchInterval: 4000 },
  });

  const liveId = active.data ?? 0n;
  const [seen, setSeen] = useState(0n);
  useEffect(() => {
    if (liveId > 0n) setSeen(liveId);
  }, [liveId]);
  const raidId = liveId > 0n ? liveId : seen;
  const raid = useReadContract({
    address: FOG ?? undefined,
    abi: fogAbi,
    functionName: "raid",
    args: [raidId],
    query: { enabled: Boolean(FOG && raidId > 0n && onSepolia), refetchInterval: 4000 },
  });

  const armed = useReadContract({
    address: CUSDT,
    abi: wrapperAbi,
    functionName: "isOperator",
    args: address && FOG ? [address, FOG] : undefined,
    query: { enabled: Boolean(address && FOG && onSepolia), refetchInterval: 4000 },
  });

  const publicBalance = useReadContract({
    address: UNDERLYING,
    abi: underlyingAbi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: Boolean(address && onSepolia), refetchInterval: 8000 },
  });

  const house = useReadContract({
    address: FOG ?? undefined,
    abi: fogAbi,
    functionName: "houseFloat",
    query: { enabled: Boolean(FOG && onSepolia), refetchInterval: 8000 },
  });

  const open = useReadContract({
    address: FOG ?? undefined,
    abi: fogAbi,
    functionName: "openCount",
    query: { enabled: Boolean(FOG && onSepolia), refetchInterval: 8000 },
  });

  const view = raid.data as RaidView | undefined;
  const status = view ? Number(view[1]) : 0;
  const depth = view ? Number(view[2]) : 0;
  const pendingCell = view ? Number(view[3]) : 0;
  const unsealed = view ? view[4] : false;
  const pendingHit = view?.[5] ?? "0x";
  const funded = view?.[6] ?? "0x";
  const coeffA = view?.[7] ?? "0x";
  const coeffB = view?.[8] ?? "0x";
  const path = view ? view[9].slice(0, depth) : [];

  const settleHandle = status === 1 ? funded : status === 3 ? pendingHit : "";

  useEffect(() => {
    if (!FOG || !publicClient || !isHandle(settleHandle) || raidId === 0n) return;
    const key = `${raidId.toString()}:${settleHandle.toLowerCase()}:${retry}`;
    if (claimed.has(key)) return;
    claimed.add(key);
    const functionName = status === 1 ? "finalizeFund" : "finalizeStep";

    void (async () => {
      try {
        setBusy(status === 1 ? "Proving the entry" : "Opening the seal");
        const result = await decryptRef.current([settleHandle]);
        const hash = await writeContractAsync({
          address: FOG,
          abi: fogAbi,
          functionName,
          args: [raidId, result.abiEncodedClearValues, result.decryptionProof],
          chainId: sepolia.id,
        });
        await publicClient.waitForTransactionReceipt({ hash });
        setError(null);
      } catch (caught) {
        claimed.delete(key);
        setError(explain(caught));
      } finally {
        setBusy(null);
      }
    })();
  }, [publicClient, raidId, retry, settleHandle, status, writeContractAsync]);

  const [mines, setMines] = useState<number[] | null>(null);

  useEffect(() => {
    if (!unsealed || !isHandle(coeffA) || !isHandle(coeffB)) {
      setMines(null);
      return;
    }
    let cancel = false;
    void (async () => {
      try {
        const result = await decryptRef.current([coeffA, coeffB]);
        if (cancel) return;
        setMines(mineCells(Number(clearOf(result.clearValues, coeffA)), Number(clearOf(result.clearValues, coeffB))));
      } catch (caught) {
        if (!cancel) setError(explain(caught));
      }
    })();
    return () => {
      cancel = true;
    };
  }, [coeffA, coeffB, unsealed]);

  useEffect(() => {
    if (!armOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setArmOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [armOpen]);

  async function send(label: string, task: () => Promise<Hex>): Promise<boolean> {
    if (!publicClient) return false;
    setError(null);
    setBusy(label);
    try {
      const hash = await task();
      await publicClient.waitForTransactionReceipt({ hash });
      return true;
    } catch (caught) {
      setError(explain(caught));
      return false;
    } finally {
      setBusy(null);
    }
  }

  const locked = Boolean(busy) || writing || decrypt.isPending;
  const playing = status === 2;
  const statusLabel = status === 0 ? "Ready" : (STATUS[status] ?? "Ready");

  let score = "10.00";
  let delta = "cUSDT to open a sealed chart.";
  if (status === 2 || status === 3) {
    score = depth > 0 ? TAKE[depth] : "—";
    delta = depth > 0 ? `${depth} of 5 safe steps. A hit pays nothing.` : "Pick a cell. The first step has no payout.";
  } else if (status === 4) {
    score = "0";
    delta = "A mine. The chart is open.";
  } else if (status === 5) {
    score = depth > 0 ? TAKE[depth] : "0";
    delta = "Paid. The chart is open.";
  } else if (status === 1) {
    score = "10.00";
    delta = "Proving the 10 cUSDT entry.";
  } else if (status === 6) {
    score = "10.00";
    delta = "The entry came back.";
  }

  const dock = dockAction();

  function dockAction(): { label: string; reason: string; disabled: boolean; run?: () => void } {
    if (!isConnected) {
      return {
        label: "Connect wallet",
        reason: "A Sepolia wallet signs the raid.",
        disabled: false,
        run: () => connect({ connector: injected() }),
      };
    }
    if (!onSepolia) {
      return {
        label: "Switch to Sepolia",
        reason: "FOG is deployed on Sepolia.",
        disabled: switching,
        run: () => switchChain({ chainId: sepolia.id }),
      };
    }
    if (error && (status === 1 || status === 3)) {
      return {
        label: "Retry the proof",
        reason: error,
        disabled: locked,
        run: () => setRetry((value) => value + 1),
      };
    }
    if (playing && depth > 0) {
      return {
        label: `Take ${TAKE[depth]}`,
        reason: "A hit on the next cell pays nothing.",
        disabled: locked,
        run: () => {
          const game = fogAddress();
          void send(`Taking ${TAKE[depth]}`, () =>
            writeContractAsync({
              address: game,
              abi: fogAbi,
              functionName: "cashOut",
              chainId: sepolia.id,
            }),
          );
        },
      };
    }
    if (playing) {
      return { label: "Pick a cell", reason: "The first step has no payout yet.", disabled: true };
    }
    if (liveId !== 0n) {
      return { label: "Wait for the proof", reason: busy ?? "The seal is still closed.", disabled: true };
    }
    if (!armed.data) {
      return { label: "Buy for 10 cUSDT", reason: "Arm the contract on the Wallet tab first.", disabled: true };
    }
    return {
      label: "Buy for 10 cUSDT",
      reason: "The map stays sealed until the raid ends.",
      disabled: locked,
      run: () => {
        const game = fogAddress();
        void send("Paying 10 cUSDT", () =>
          writeContractAsync({
            address: game,
            abi: fogAbi,
            functionName: "fund",
            chainId: sepolia.id,
          }),
        );
      },
    };
  }

  return (
    <main className="phone">
      <header className="header">
        <div className="header-row">
          <h1 className="wordmark">FOG</h1>
          <button
            className="pill"
            type="button"
            onClick={() => {
              if (!isConnected) connect({ connector: injected() });
              else if (!onSepolia) switchChain({ chainId: sepolia.id });
            }}
          >
            {isConnected && address ? (onSepolia ? "Sepolia" : "Wrong network") : "Connect"}
          </button>
        </div>
        <p className="kicker">{isConnected && address ? shortAddress(address) : "Sealed chart"}</p>
        <p className="score">{score}</p>
        <p className="delta">{delta}</p>
        <span className="chip">{statusLabel}</span>
      </header>

      <div className="stage">
        {tab === "chart" ? (
          <section aria-label="Chart">
            <p className="caption">Chart</p>
            <div className="widget">
              <div className="board-scroll">
                <div className="board">
                  <span />
                  {COLUMNS.map((column) => (
                    <span className="tick" key={column}>
                      {column}
                    </span>
                  ))}
                  {Array.from({ length: 8 }, (_, row) => (
                    <Row
                      key={row}
                      row={row}
                      path={path}
                      mines={mines}
                      pending={status === 3 ? pendingCell : null}
                      bust={status === 4 ? pendingCell : null}
                      disabled={!playing || locked || !address}
                      onStep={(cell) => {
                        const game = fogAddress();
                        void send("Sending the step", () =>
                          writeContractAsync({
                            address: game,
                            abi: fogAbi,
                            functionName: "step",
                            args: [cell],
                            chainId: sepolia.id,
                          }),
                        );
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>
            
          </section>
        ) : null}

        {tab === "wallet" ? (
          <section aria-label="Wallet">
            <p className="caption">Wallet</p>
            <div className="widget">
              <ul className="rows">
                <li className="row">
                  <div>
                    <p className="row-title">Test USDT</p>
                    <p className="row-meta">
                      {publicBalance.data === undefined ? "Not available" : formatCusdt(publicBalance.data)}
                    </p>
                  </div>
                  <button
                    className="secondary"
                    type="button"
                    disabled={!address || !onSepolia || locked}
                    onClick={() => {
                      if (!address) return;
                      void send("Minting test USDT", () =>
                        writeContractAsync({
                          address: UNDERLYING,
                          abi: underlyingAbi,
                          functionName: "mint",
                          args: [address, MINT],
                          chainId: sepolia.id,
                        }),
                      );
                    }}
                  >
                    Mint 100
                  </button>
                </li>
                <li className="row">
                  <div>
                    <p className="row-title">Shield</p>
                    <p className="row-meta">100 into cUSDT</p>
                  </div>
                  <button
                    className="secondary"
                    type="button"
                    disabled={!address || !onSepolia || locked}
                    onClick={() => {
                      if (!address) return;
                      void (async () => {
                        const approved = await send("Approving the wrapper", () =>
                          writeContractAsync({
                            address: UNDERLYING,
                            abi: underlyingAbi,
                            functionName: "approve",
                            args: [CUSDT, SHIELD],
                            chainId: sepolia.id,
                          }),
                        );
                        if (!approved) return;
                        await send("Shielding 100 cUSDT", () =>
                          writeContractAsync({
                            address: CUSDT,
                            abi: wrapperAbi,
                            functionName: "wrap",
                            args: [address, SHIELD],
                            chainId: sepolia.id,
                          }),
                        );
                      })();
                    }}
                  >
                    Shield 100
                  </button>
                </li>
                <li className="row">
                  <div>
                    <p className="row-title">Operator</p>
                    <p className="row-meta">{armed.data ? "Armed for this hour" : "Not armed"}</p>
                  </div>
                  <button
                    className="secondary"
                    type="button"
                    disabled={!address || !FOG || !onSepolia || locked || armed.data === true}
                    onClick={() => setArmOpen(true)}
                  >
                    Arm
                  </button>
                </li>
              </ul>
            </div>
            <p className="note">
              Arming lets this contract move your whole cUSDT balance until the hour ends. Use a demo wallet. The first
              proof downloads the FHE parameters.
            </p>
            {isConnected ? (
              <p className="note">
                <button className="secondary" type="button" onClick={() => disconnect()}>
                  Disconnect
                </button>
              </p>
            ) : null}
          </section>
        ) : null}

        {tab === "raid" ? (
          <section aria-label="Raid">
            <p className="caption">Raid</p>
            <div className="widget">
              <ul className="rows">
                <li className="row">
                  <p className="row-title">House float</p>
                  <p className="row-meta">
                    {house.data === undefined ? "Not available" : `${formatCusdt(house.data)} cUSDT`}
                  </p>
                </li>
                <li className="row">
                  <p className="row-title">Open raids</p>
                  <p className="row-meta">{open.data === undefined ? "Not available" : open.data.toString()}</p>
                </li>
                <li className="row">
                  <p className="row-title">Depth</p>
                  <p className="row-meta">{depth} of 5</p>
                </li>
                <li className="row">
                  <p className="row-title">Stop now</p>
                  <p className="row-meta">{depth > 0 ? TAKE[depth] : "—"}</p>
                </li>
              </ul>
            </div>
            <p className="caption caption-next">Payout table</p>
            <div className="widget">
              <ul className="rows">
                {TAKE.slice(1).map((take, index) => (
                  <li className="row" key={take}>
                    <p className="row-title">{index + 1} safe</p>
                    <p className="row-meta">{take}</p>
                  </li>
                ))}
              </ul>
            </div>
            {FOG ? (
              <p className="note">
                <a href={`https://sepolia.etherscan.io/address/${FOG}`}>View the contract</a>
              </p>
            ) : null}
          </section>
        ) : null}

        {error && !(status === 1 || status === 3) ? (
          <p className="alert" role="alert">
            {error}
          </p>
        ) : null}
      </div>

      {armOpen ? null : (
        <div className="dock">
          <p>{busy ?? dock.reason}</p>
          <button
            className="primary"
            type="button"
            disabled={dock.disabled || Boolean(busy)}
            aria-busy={Boolean(busy)}
            onClick={dock.run}
          >
            {busy ? <span className="spinner" aria-hidden="true" /> : null}
            {busy ?? dock.label}
          </button>
        </div>
      )}

      <nav className="tabs" aria-label="Sections">
        <TabButton current={tab} id="chart" label="Chart" onSelect={setTab} icon={<ChartIcon />} />
        <TabButton current={tab} id="wallet" label="Wallet" onSelect={setTab} icon={<WalletIcon />} />
        <TabButton current={tab} id="raid" label="Raid" onSelect={setTab} icon={<RaidIcon />} />
      </nav>

      {armOpen ? (
        <>
          <button className="scrim" type="button" aria-label="Close" onClick={() => setArmOpen(false)} />
          <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="arm-title">
            <div className="grabber" />
            <h2 id="arm-title">Arm Fog for one hour</h2>
            <p>Fog can move this wallet’s whole cUSDT balance until the hour ends. Use a demo wallet.</p>
            <div className="sheet-actions">
              <button
                className="primary"
                type="button"
                disabled={locked}
                onClick={() => {
                  const game = fogAddress();
                  const until = Math.floor(Date.now() / 1000) + 3600;
                  setArmOpen(false);
                  void send("Arming the contract", () =>
                    writeContractAsync({
                      address: CUSDT,
                      abi: wrapperAbi,
                      functionName: "setOperator",
                      args: [game, until],
                      chainId: sepolia.id,
                    }),
                  );
                }}
              >
                Arm for 1 hour
              </button>
              <button className="secondary" type="button" onClick={() => setArmOpen(false)}>
                Keep it unarmed
              </button>
            </div>
          </div>
        </>
      ) : null}
    </main>
  );
}

function TabButton({
  current,
  id,
  label,
  icon,
  onSelect,
}: {
  current: Tab;
  id: Tab;
  label: string;
  icon: ReactNode;
  onSelect: (tab: Tab) => void;
}) {
  return (
    <button type="button" aria-current={current === id ? "page" : undefined} onClick={() => onSelect(id)}>
      {icon}
      {label}
    </button>
  );
}

function ChartIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M2 2h4v4H2V2Zm8 0h4v4h-4V2ZM2 10h4v4H2v-4Zm8 0h4v4h-4v-4Z"
      />
    </svg>
  );
}

function WalletIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M2 4.5A1.5 1.5 0 0 1 3.5 3h9A1.5 1.5 0 0 1 14 4.5v7a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7ZM11 8.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
      />
    </svg>
  );
}

function RaidIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path fill="currentColor" d="M3 3h10v2H3V3Zm0 4h10v2H3V7Zm0 4h7v2H3v-2Z" />
    </svg>
  );
}

function Row({
  row,
  path,
  mines,
  pending,
  bust,
  disabled,
  onStep,
}: {
  row: number;
  path: number[];
  mines: number[] | null;
  pending: number | null;
  bust: number | null;
  disabled: boolean;
  onStep: (cell: number) => void;
}) {
  return (
    <>
      <span className="tick">{row + 1}</span>
      {Array.from({ length: 8 }, (_, column) => {
        const cell = row * 8 + column;
        const stepped = path.includes(cell);
        const mine = mines?.includes(cell) ?? false;
        const sealed = pending === cell;
        const hit = bust === cell;
        const className = [
          "cell",
          stepped && mines ? "safe-open" : "",
          stepped && !mines ? "stepped" : "",
          mine ? "mine" : "",
          sealed || hit ? "sealed" : "",
        ]
          .filter(Boolean)
          .join(" ");
        const mark = mine ? "Hit" : stepped ? "Safe" : "";
        const label = mine ? "Mine" : stepped ? "Safe" : sealed ? "Sealed" : `Row ${row + 1}, column ${column + 1}`;
        return (
          <button
            key={cell}
            className={className}
            type="button"
            disabled={disabled || stepped}
            aria-label={label}
            aria-busy={sealed}
            onClick={() => onStep(cell)}
          >
            {mark}
          </button>
        );
      })}
    </>
  );
}
