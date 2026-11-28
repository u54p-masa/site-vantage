// レンダラの入口。
import { bootstrapApplication } from '@angular/platform-browser';
import { AppShell } from './app/app-shell.ts';
import { appConfig } from './app.config.ts';

bootstrapApplication(AppShell, appConfig).catch((error: unknown) => console.error(error));
