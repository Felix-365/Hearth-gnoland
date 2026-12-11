export const config = {
  rpcUrl: "https://rpc.onyx.testnets.gno.land:443",
  chainId: "onyx-1",
  realmPath:
    "gno.land/r/g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt/hearth",
  denom: "ugnot",
  microUnitsPerGnot: 1_000_000n,
} as const;

export const addressPattern = /^g1[a-z0-9]{38}$/;
