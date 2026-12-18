export const MASKED_SECRET = '••••••••';

const mask = (value: unknown) => {
  if (value === null || value === undefined || value === '') return value;
  return MASKED_SECRET;
};

// Keep model selection available without exposing instance-wide credentials.
export function visibleProvider<
  T extends {
    apiKey?: unknown;
    baseURL?: unknown;
    config?: unknown;
    models?: any[];
  },
>(provider: T, _admin: boolean): T {
  return {
    ...provider,
    apiKey: mask(provider.apiKey),
    config: null,
    ...(provider.models
      ? { models: provider.models.map((model) => visibleModel(model)) }
      : {}),
  };
}

export function visibleModel<T extends { config?: unknown; provider?: any }>(
  model: T,
  _admin = false,
): T {
  return {
    ...model,
    config: null,
    ...(model.provider
      ? { provider: visibleProvider(model.provider, false) }
      : {}),
  };
}
