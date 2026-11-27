import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import { readCodeMap } from '../src/outputs.js';
import { isTestFile, renderMap } from '../src/queries/map.js';
import { scan } from '../src/scan/scan.js';
import { REPO, tempDir, writeFiles } from './helpers.js';

const CLI = path.join(REPO, 'dist', 'src', 'cli.js');

async function scanFiles(files: Record<string, string>) {
  const root = tempDir();
  writeFiles(root, files);
  const out = path.join(tempDir(), 'out');
  const result = await scan({ root, out, packs: PACKS });
  fs.rmSync(root, { recursive: true, force: true });
  return { out, map: result.map };
}

test('Phase 1: TypeScript AST signals extract entrypoints, throws, and closed-vocabulary roles', async () => {
  const { out, map } = await scanFiles({
    'src/controllers/album.controller.ts': `
      import { Controller, Get, Post, UseGuards } from '@nestjs/common';

      @Controller('albums')
      @UseGuards(AuthGuard)
      export class AlbumController {
        @Get(':id')
        async getAlbum(id: string): Promise<void> {
          if (!id) throw new BadRequestException('missing');
          throw new UnauthorizedException();
        }

        @Post()
        async createAlbum(): Promise<void> {}
      }
    `,
    'src/workers/media.worker.ts': `
      import fs from 'node:fs/promises';
      import { OnEvent, OnJob, Cron } from '../decorators';

      export class MediaWorker {
        @OnEvent('asset.upload')
        async handleUpload(): Promise<void> {
          await fs.readFile('x');
        }

        @OnJob({ name: JobName.ThumbnailGeneration, queue: QueueName.Thumbnail })
        async generateThumb(): Promise<void> {}

        @Cron('0 * * * *')
        async cleanup(): Promise<void> {}
      }
    `,
    'src/repositories/album.repository.ts': `
      import { Kysely } from 'kysely';
      export class AlbumRepository {
        constructor(private db: Kysely<unknown>) {}
        async findAll(): Promise<void> {}
      }
    `,
    'src/ui/AlbumCard.tsx': `
      import React from 'react';
      export function AlbumCard() {
        return <div className="card">Album</div>;
      }
    `,
  });

  const controller = map.files.find((f) => f.path === 'src/controllers/album.controller.ts')!;
  assert.deepEqual(controller.roles, ['http', 'auth']);
  const ctrlClass = controller.symbols.find((s) => s.name === 'AlbumController')!;
  assert.deepEqual(ctrlClass.entrypoints, ['route:albums']);
  const getAlbum = ctrlClass.members!.find((m) => m.name === 'getAlbum')!;
  assert.deepEqual(getAlbum.entrypoints, ['GET /:id']);
  assert.deepEqual(getAlbum.throws, ['BadRequestException', 'UnauthorizedException']);
  const createAlbum = ctrlClass.members!.find((m) => m.name === 'createAlbum')!;
  assert.deepEqual(createAlbum.entrypoints, ['POST /']);

  const worker = map.files.find((f) => f.path === 'src/workers/media.worker.ts')!;
  assert.deepEqual(worker.roles, ['event', 'job', 'io']);
  const workerClass = worker.symbols.find((s) => s.name === 'MediaWorker')!;
  assert.deepEqual(workerClass.members!.find((m) => m.name === 'handleUpload')!.entrypoints, ['event:asset.upload']);
  assert.deepEqual(workerClass.members!.find((m) => m.name === 'generateThumb')!.entrypoints, ['job:JobName.ThumbnailGeneration']);
  assert.deepEqual(workerClass.members!.find((m) => m.name === 'cleanup')!.entrypoints, ['cron:0 * * * *']);

  const repo = map.files.find((f) => f.path === 'src/repositories/album.repository.ts')!;
  assert.deepEqual(repo.roles, ['db']);

  const ui = map.files.find((f) => f.path === 'src/ui/AlbumCard.tsx')!;
  assert.deepEqual(ui.roles, ['ui']);

  // Brief surfaces roles, entrypoints, and throws.
  const brief = execFileSync('node', [CLI, 'brief', 'src/controllers/album.controller.ts', '--out', out], { encoding: 'utf8' });
  assert.ok(brief.includes('[http, auth]'));
  assert.ok(brief.includes('[route:albums]'));
  assert.ok(brief.includes('[GET /:id] throws: BadRequestException, UnauthorizedException'));
});

test('Phase 1: C# AST signals extract attribute entrypoints, throws, and roles', async () => {
  const { map } = await scanFiles({
    'src/Api/OrdersController.cs': `
      using Microsoft.AspNetCore.Mvc;
      using Microsoft.AspNetCore.Authorization;

      namespace Shop.Api;

      [ApiController]
      [Route("api/[controller]")]
      [Authorize]
      public class OrdersController : ControllerBase
      {
          [HttpGet("{id}")]
          public string Get(int id)
          {
              if (id <= 0) throw new ArgumentException("bad");
              if (id == 99) throw new UnauthorizedAccessException();
              return "ok";
          }

          [HttpPost]
          public void Create() {}
      }
    `,
    'src/Data/ShopContext.cs': `
      using Microsoft.EntityFrameworkCore;
      using System.IO;

      namespace Shop.Data;

      public class ShopContext : DbContext
      {
          public void SaveBackup() {}
      }
    `,
    'src/Workers/SyncWorker.cs': `
      using Microsoft.Extensions.Hosting;

      namespace Shop.Workers;

      public class SyncWorker : BackgroundService
      {
          [Function("SyncOrders")]
          public void Run() {}
      }
    `,
  });

  const ctrl = map.files.find((f) => f.path === 'src/Api/OrdersController.cs')!;
  assert.deepEqual(ctrl.roles, ['http', 'auth']);
  const ctrlClass = ctrl.symbols.find((s) => s.name === 'OrdersController')!;
  assert.deepEqual(ctrlClass.entrypoints, ['route:api/[controller]']);
  const getMethod = ctrlClass.members!.find((m) => m.name === 'Get')!;
  assert.deepEqual(getMethod.entrypoints, ['GET /{id}']);
  assert.deepEqual(getMethod.throws, ['ArgumentException', 'UnauthorizedAccessException']);
  const createMethod = ctrlClass.members!.find((m) => m.name === 'Create')!;
  assert.deepEqual(createMethod.entrypoints, ['POST /']);

  const db = map.files.find((f) => f.path === 'src/Data/ShopContext.cs')!;
  assert.deepEqual(db.roles, ['db', 'io']);

  const worker = map.files.find((f) => f.path === 'src/Workers/SyncWorker.cs')!;
  assert.deepEqual(worker.roles, ['job']);
  assert.deepEqual(worker.symbols[0].members![0].entrypoints, ['job:SyncOrders']);
});

test('Phase 1: map --zoom 0|1|2 and --include-tests work via library and CLI', async () => {
  const { out } = await scanFiles({
    'src/controllers/album.controller.ts': `
      @Controller('albums')
      export class AlbumController {
        @Get(':id')
        getAlbum() {}
        deleteAlbum() {}
      }
    `,
    'src/controllers/album.controller.spec.ts': `
      export function makeMockController() {}
    `,
    'src/repositories/album.repository.ts': `
      import { Kysely } from 'kysely';
      export class AlbumRepository {
        findById() {}
        save() {}
      }
    `,
    'src/services/album.service.ts': `
      export class AlbumService {
        list() {}
        remove() { throw new UnauthorizedException(); }
      }
      export function helperFn() {}
    `,
    'test/e2e/album.e2e-spec.ts': `
      export class AlbumE2E {}
    `,
  });

  assert.equal(isTestFile('src/controllers/album.controller.spec.ts'), true);
  assert.equal(isTestFile('test/e2e/album.e2e-spec.ts'), true);
  assert.equal(isTestFile('src/OrdersTests.cs'), true);
  assert.equal(isTestFile('lib/order_test.dart'), true);
  assert.equal(isTestFile('src/controllers/album.controller.ts'), false);

  const map = readCodeMap(out);

  // Zoom 0: folders with file counts and dominant roles, excluding test files by default
  const z0 = renderMap(map, { zoom: 0 });
  assert.ok(z0.includes('src/ (3 files) [http, db, auth]'), z0);
  assert.ok(z0.includes('  controllers/ (1 file) [http]'), z0);
  assert.ok(z0.includes('  repositories/ (1 file) [db]'), z0);
  assert.ok(z0.includes('  services/ (1 file) [auth]'), z0);
  assert.ok(!z0.includes('test/'), z0);

  // Zoom 0 with --include-tests includes test files/folders
  const z0Tests = renderMap(map, { zoom: 0, includeTests: true });
  assert.ok(z0Tests.includes('controllers/ (2 files)'), z0Tests);
  assert.ok(z0Tests.includes('test/ (1 file)'), z0Tests);

  // Zoom 1: files + top-level symbols only (NO method lists), role tags, tests excluded
  const z1 = execFileSync('node', [CLI, 'map', '--zoom', '1', '--out', out], { encoding: 'utf8' });
  assert.ok(z1.includes('album.controller.ts: class AlbumController [http]'), z1);
  assert.ok(z1.includes('album.service.ts: class AlbumService | helperFn() [auth]'), z1);
  assert.ok(!z1.includes('getAlbum()'), 'zoom 1 must omit method lists');
  assert.ok(!z1.includes('album.controller.spec.ts'), 'zoom 1 excludes test files by default');

  // Zoom 1 with --include-tests shows test files
  const z1Tests = execFileSync('node', [CLI, 'map', '--zoom', '1', '--include-tests', '--out', out], { encoding: 'utf8' });
  assert.ok(z1Tests.includes('album.controller.spec.ts: makeMockController()'), z1Tests);

  // Zoom 2: method-level compact map (matches default)
  const z2 = execFileSync('node', [CLI, 'map', '--zoom', '2', '--out', out], { encoding: 'utf8' });
  const zDefault = execFileSync('node', [CLI, 'map', '--out', out], { encoding: 'utf8' });
  assert.equal(z2, zDefault);
  assert.ok(z2.includes('class AlbumController { getAlbum(), deleteAlbum() }'), z2);

  // Invalid zoom exits with code 2
  assert.throws(() => execFileSync('node', [CLI, 'map', '--zoom', '3', '--out', out], { encoding: 'utf8', stdio: 'pipe' }), /map --zoom must be 0, 1, or 2/);
});
