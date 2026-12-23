/**
 * Loaded into every test and into the built command (NODE_OPTIONS): nothing goes
 * past this computer. With an emulator's address in FAKE_LIDL, every HTTPS
 * request is led to it under the name it asked for; without it, it fails.
 */
import { Agent } from "node:https";
import net from "node:net";

const local = (host) => host === undefined || ["127.0.0.1", "localhost", "::1"].includes(host);
const refuse = (host) => new Error(`The tests keep this program off the internet (${host})`);

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof options === "object" ? options?.host : typeof args[1] === "string" ? args[1] : undefined;
  if (!local(host)) return void process.nextTick(() => this.destroy(refuse(host))) ?? this;
  return connect.apply(this, args);
};
Agent.prototype.createConnection = (options, done) => {
  if (!process.env.FAKE_LIDL) return void done(refuse(options.host));
  const to = new URL(process.env.FAKE_LIDL);
  done(null, net.connect({ host: to.hostname, port: Number(to.port) }));
};

