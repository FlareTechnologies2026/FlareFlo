Object.assign(process.env, {
  MONGODB_URI: 'mongodb://127.0.0.1:1/unused',
  AUTH_SECRET: 'test-secret-test-secret-test-secret',
  AUTH_GOOGLE_ID: 'test',
  AUTH_GOOGLE_SECRET: 'test',
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  APP_URL: 'http://localhost:3000',
});
