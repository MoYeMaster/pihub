// A server-only reference for using a provider's stored login at its own service.
import { method, nul, obj, str, union } from "@earendil-works/pi-roam/v1";
import { ProviderId, ProviderTypeId, SignInMethod } from "./contract.ts";
import { providersPlugin } from "./plugin.ts";

export const StoredProviderRequest = obj({ provider: ProviderId, providerType: ProviderTypeId });
export const StoredProviderKey = union([obj({ method: SignInMethod, key: str() }), nul()]);

/** Resolves a provider's stored login under the native provider store's refresh lease. */
export const StoredProviderAuthorization = providersPlugin.local("stored-provider-authorization", {
	version: 1,
	params: {},
	members: { resolve: method(StoredProviderRequest, StoredProviderKey) },
});
