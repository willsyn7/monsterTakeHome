import { app } from './app';

const port = Number(process.env['PORT'] || 8080);

app.listen(port, 'localhost', () => {
  console.log(`Local API listening at http://localhost:${port}`);
});
