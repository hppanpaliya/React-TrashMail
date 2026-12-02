const { BlockList, isIP } = require("node:net");
const config = require("../config");
const { domainOf, parseAddress } = require("./outboundMailService");

const verificationHeader = "x-jsmails-verified-from";

const gatewayEnabled = () => Boolean(isIP(config.trustedInboundGatewayIp));
const addressFamily = (address) => isIP(address) === 6 ? "ipv6" : "ipv4";
const canonicalMailbox = (address) => `${address.slice(0, address.lastIndexOf("@"))}@${domainOf(address)}`;

function senderAuthenticatedByGateway(message, peerIp) {
  if (!gatewayEnabled() || !isIP(peerIp)) return false;
  const gatewayIp = config.trustedInboundGatewayIp;
  const allowed = new BlockList();
  allowed.addAddress(gatewayIp, addressFamily(gatewayIp));
  if (!allowed.check(peerIp, addressFamily(peerIp))) return false;

  const lines = message.headerLines || [];
  const assertions = lines.filter(({ key }) => key === verificationHeader);
  if (assertions.length !== 1 || lines.filter(({ key }) => key === "from").length !== 1) return false;
  const from = message.from?.value;
  const original = from?.length === 1 ? parseAddress(from[0]?.address) : null;
  const line = assertions[0].line;
  if (!original || typeof line !== "string" || /[\r\n]/.test(line)) return false;
  const asserted = parseAddress(line.slice(line.indexOf(":") + 1));
  return Boolean(asserted && canonicalMailbox(asserted) === canonicalMailbox(original));
}

module.exports = { gatewayEnabled, senderAuthenticatedByGateway };
