import { Networks } from "@stellar/stellar-sdk";
import { check, wallet } from "@fuse/core";
export const names = [
  "Varial",
  "xBull",
  "LOBSTR",
  "Rabet",
  "MetaMask",
  "HOT",
  "Hana",
] as const;
export type Name = (typeof names)[number];
// Rabet 1.8.0 injects the same interface used by Wallets Kit's RabetModule.
type Rabet = {
  connect(): Promise<{ publicKey: string }>;
  sign(xdr: string, network: "mainnet"): Promise<{ xdr: string }>;
};
function rabet() {
  const provider = (window as Window & { rabet?: Rabet }).rabet;
  if (!provider?.connect || !provider.sign)
    throw new Error("Install or unlock the Rabet extension, then reload Fuse.");
  return provider;
}
type Hot = {
  request(
    method: "stellar:getAddress",
    options: Record<string, never>,
  ): Promise<{ address: string }>;
  request(
    method: "stellar:signTransaction",
    options: { xdr: string; accountToSign: string },
  ): Promise<{ signedTxXdr: string; signerAddress: string }>;
};
function hot() {
  const provider = (window as Window & { hotExtension?: Hot }).hotExtension;
  if (!provider?.request)
    throw new Error("Install or unlock HOT Wallet, then reload Fuse.");
  return provider;
}
type Hana = {
  getPublicKey(): Promise<string>;
  signTransaction(options: {
    xdr: string;
    accountToSign: string;
    networkPassphrase: string;
  }): Promise<string>;
};
function hana() {
  const provider = (window as Window & { hanaWallet?: { stellar?: Hana } })
    .hanaWallet?.stellar;
  if (!provider?.getPublicKey || !provider.signTransaction)
    throw new Error("Open Hana, enable Stellar and reconnect.");
  return provider;
}
let metaMask:
  import("@metamask/connect-stellar").MetaMaskStellarAdapter | undefined;
async function getMetaMask() {
  const { MetaMaskStellarAdapter } = await import("@metamask/connect-stellar");
  return (metaMask ??= new MetaMaskStellarAdapter());
}
export async function connect(name: Name) {
  let address = "";
  if (name === "Varial") {
    const v = await import("@stellar/varial-sdk");
    address = (await v.requestAccess()).address;
    check(
      address &&
        (await v.getNetworkDetails()).networkPassphrase === Networks.PUBLIC,
      "Connect Varial on Stellar mainnet.",
    );
  } else if (name === "MetaMask") {
    const result = await (await getMetaMask()).requestAccess();
    check(
      !result.error && result.address,
      "Connect a Stellar account in MetaMask.",
    );
    address = result.address;
  } else if (name === "Hana") {
    address = await hana().getPublicKey();
  } else if (name === "HOT") {
    address = (await hot().request("stellar:getAddress", {}))?.address;
  } else if (name === "Rabet") {
    address = (await rabet().connect()).publicKey;
  } else if (name === "LOBSTR") {
    address = await (
      await import("@lobstrco/signer-extension-api")
    ).getPublicKey();
  } else {
    const x = new (
      await import("@creit.tech/xbull-wallet-connect")
    ).xBullWalletConnect();
    try {
      address = await x.connect();
    } finally {
      x.closeConnections();
    }
  }
  check(
    wallet.safeParse(address).success,
    "Wallet unavailable. Unlock the extension and try again.",
  );
  return { address, name };
}
export type Connected = Awaited<ReturnType<typeof connect>>;
export async function sign({ name, address }: Connected, xdr: string) {
  if (name === "Varial") {
    const v = await import("@stellar/varial-sdk");
    check(
      (await v.getAddress()).address === address &&
        (await v.getNetworkDetails()).networkPassphrase === Networks.PUBLIC,
      "Wallet or network changed.",
    );
    const result = await v.signTransaction(xdr, {
      address,
      networkPassphrase: Networks.PUBLIC,
    });
    check(result.signedTxXdr, "Signature declined.");
    return result.signedTxXdr;
  }
  if (name === "MetaMask") {
    const provider = await getMetaMask();
    const current = await provider.getAddress();
    check(
      !current.error && current.address === address,
      "Reconnect your wallet.",
    );
    const result = await provider.signTransaction(xdr, {
      address,
      networkPassphrase: Networks.PUBLIC,
    });
    check(
      !result.error && result.signedTxXdr,
      "MetaMask did not sign the transaction.",
    );
    check(
      !result.signerAddress || result.signerAddress === address,
      "Reconnect your wallet.",
    );
    return result.signedTxXdr;
  }
  if (name === "Hana") {
    const signed = await hana()
      .signTransaction({
        xdr,
        accountToSign: address,
        networkPassphrase: Networks.PUBLIC,
      })
      .catch(() => {
        throw new Error("Hana did not sign the transaction.");
      });
    check(typeof signed === "string" && signed, "Signature declined.");
    return signed;
  }
  if (name === "HOT") {
    // Each getAddress opens another consent popup. Pin the signer here,
    // then verify the returned account and the signature before relay.
    const result = await hot()
      .request("stellar:signTransaction", { xdr, accountToSign: address })
      .catch(() => {
        throw new Error("HOT Wallet did not sign the transaction.");
      });
    check(result?.signedTxXdr, "Signature declined.");
    check(result.signerAddress === address, "Reconnect your wallet.");
    return result.signedTxXdr;
  }
  if (name === "Rabet") {
    const provider = rabet();
    check(
      (await provider.connect()).publicKey === address,
      "Reconnect your wallet.",
    );
    const result = await provider.sign(xdr, "mainnet").catch(() => {
      throw new Error("Rabet did not sign the transaction. Check your wallet.");
    });
    check(result?.xdr, "Signature declined.");
    return result.xdr;
  }
  if (name === "LOBSTR") {
    const l = await import("@lobstrco/signer-extension-api");
    check((await l.getPublicKey()) === address, "Reconnect your wallet.");
    return l.signTransaction(xdr);
  }
  const x = new (
    await import("@creit.tech/xbull-wallet-connect")
  ).xBullWalletConnect();
  try {
    return await x.sign({ xdr, publicKey: address, network: Networks.PUBLIC });
  } finally {
    x.closeConnections();
  }
}
