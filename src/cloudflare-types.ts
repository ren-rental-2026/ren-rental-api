export type RateLimitBinding = {
  limit(input: { key: string }): Promise<{ success: boolean }>;
};
