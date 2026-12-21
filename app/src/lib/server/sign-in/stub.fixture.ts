/**
 * A stand-in for Google's and GitHub's servers for the tests of sign-in (ADR-0045): a local HTTP server on
 * 127.0.0.1 that answers the token and user requests and remembers what it was asked. Each answer closes its
 * connection, so a test never waits on a kept-alive one. Not part of the app.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Endpoints, Provider, ProviderConfig } from './providers.ts';

export type Seen = {
	method: string;
	path: string;
	headers: IncomingMessage['headers'];
	body: string;
};

export type Who = {
	google: { sub: string; email: string; email_verified: unknown };
	github: { id: number; emails: { email: string; primary: boolean; verified: boolean }[] };
};

export type Stub = {
	url: string;
	seen: Seen[];
	who: Who;
	/** The token step answers 400 while this is true. */
	refuseToken: boolean;
	config: (provider: Provider) => ProviderConfig;
	close: () => Promise<void>;
};

export async function startStub(): Promise<Stub> {
	const stub = {
		seen: [] as Seen[],
		refuseToken: false,
		who: {
			google: { sub: 'g-1', email: 'someone@example.com', email_verified: true },
			github: {
				id: 4242,
				emails: [{ email: 'someone@example.com', primary: true, verified: true }]
			}
		} as Who
	};
	const server: Server = createServer((request, response) => {
		let body = '';
		request.on('data', (chunk: Buffer) => (body += chunk.toString()));
		request.on('end', () => {
			const path = request.url ?? '';
			stub.seen.push({ method: request.method ?? '', path, headers: request.headers, body });
			const send = (status: number, value: unknown) => {
				response.writeHead(status, { 'content-type': 'application/json', connection: 'close' });
				response.end(JSON.stringify(value));
			};
			if (path.endsWith('/token')) {
				if (stub.refuseToken) return send(400, { error: 'invalid_grant' });
				return send(200, { access_token: 'stub-access-1', token_type: 'bearer' });
			}
			if (request.headers.authorization !== 'Bearer stub-access-1')
				return send(401, { error: 'bad_token' });
			if (path === '/google/userinfo') return send(200, stub.who.google);
			if (path === '/github/user') return send(200, { id: stub.who.github.id, login: 'someone' });
			if (path === '/github/emails') return send(200, stub.who.github.emails);
			send(404, {});
		});
	});
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	const endpoints: Record<Provider, Endpoints> = {
		google: {
			authorize: `${url}/google/authorize`,
			token: `${url}/google/token`,
			userinfo: `${url}/google/userinfo`
		},
		github: {
			authorize: `${url}/github/authorize`,
			token: `${url}/github/token`,
			user: `${url}/github/user`,
			emails: `${url}/github/emails`
		}
	};
	return Object.assign(stub, {
		url,
		config: (provider: Provider): ProviderConfig => ({
			provider,
			clientId: 'client-id-of-kairan',
			clientSecret: 'stub-secret-1',
			scope: provider === 'google' ? 'openid email profile' : 'user:email',
			endpoints: endpoints[provider],
			standIn: false
		}),
		close: () =>
			new Promise<void>((done) => {
				server.closeAllConnections();
				server.close(() => done());
			})
	});
}
