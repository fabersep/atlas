import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import { flow, impact, renderFlow, UnknownSymbolError } from '../src/queries/flow.js';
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

test('Phase 2: TypeScript flow and impact resolve inherited deps, implements, events, jobs, and cycles', async () => {
  const { out, map } = await scanFiles({
    'src/base.service.ts': `
      import { EventRepository } from './event.repository';
      import { JobRepository } from './job.repository';
      export class BaseService {
        constructor(
          protected eventRepository: EventRepository,
          protected jobRepository: JobRepository,
        ) {}
      }
    `,
    'src/event.repository.ts': `
      export class EventRepository {
        emit(name: string, payload: unknown): void {}
      }
    `,
    'src/job.repository.ts': `
      export class JobRepository {
        queue(job: { name: string }): void {}
      }
    `,
    'src/order.repository.ts': `
      export interface IOrderRepository {
        save(id: string): void;
      }
      export class SqlOrderRepository implements IOrderRepository {
        save(id: string): void {
          console.log(id);
          this.db.insertInto('orders');
        }
      }
    `,
    'src/order.service.ts': `
      import { BaseService } from './base.service';
      import { IOrderRepository } from './order.repository';
      export class OrderService extends BaseService {
        constructor(private orderRepo: IOrderRepository, eventRepo: any, jobRepo: any) {
          super(eventRepo, jobRepo);
        }
        place(id: string): void {
          if (!id) throw new BadRequestException('missing');
          this.orderRepo.save(id);
          this.eventRepository.emit('OrderPlaced', { id });
          this.jobRepository.queue({ name: JobName.SendReceipt });
        }
      }
    `,
    'src/order.controller.ts': `
      import { OrderService } from './order.service';
      @Controller('orders')
      export class OrderController {
        constructor(private service: OrderService) {}
        @Post()
        create(id: string): void {
          this.service.place(id);
        }
      }
    `,
    'src/audit.service.ts': `
      export class AuditService {
        @OnEvent('OrderPlaced')
        onOrderPlaced(): void {}
        @OnJob({ name: JobName.SendReceipt })
        sendReceipt(): void {}
      }
    `,
    'src/cycle.ts': `
      export function ping(): void { pong(); }
      export function pong(): void { ping(); }
    `,
  });

  // Downstream flow from OrderController.create
  const down = flow(map, 'OrderController.create', { depth: 5 });
  const text = renderFlow(down);
  assert.ok(text.includes('OrderController.create (src/order.controller.ts:'), text);
  assert.ok(text.includes('[POST /]'), text);
  assert.ok(text.includes('──calls──▶ OrderService.place'), text);
  assert.ok(text.includes('[throws: BadRequestException]'), text);
  assert.ok(text.includes('──calls──▶ IOrderRepository.save'), text);
  assert.ok(text.includes('──impl──▶ SqlOrderRepository.save'), text);
  assert.ok(text.includes('[db]'), text);
  assert.ok(text.includes('──emits──▶ event:OrderPlaced'), text);
  assert.ok(text.includes('──handles──▶ AuditService.onOrderPlaced'), text);
  assert.ok(text.includes('──queues──▶ job:JobName.SendReceipt'), text);
  assert.ok(text.includes('──handles──▶ AuditService.sendReceipt'), text);
  assert.ok(!text.includes('console.log'), 'stdlib noise must be filtered out');

  // Upstream impact of AuditService.onOrderPlaced reaches OrderController.create through event bridge
  const up = impact(map, 'AuditService.onOrderPlaced', { depth: 5 });
  const upText = renderFlow(up);
  assert.ok(upText.includes('◀──handles── event:OrderPlaced'), upText);
  assert.ok(upText.includes('◀──emits── OrderService.place'), upText);
  assert.ok(upText.includes('◀──calls── OrderController.create'), upText);

  // Cycle guard terminates cleanly
  const cyc = renderFlow(flow(map, 'ping', { depth: 6 }));
  assert.ok(cyc.includes('(cycle)'), cyc);

  // CLI commands work (text + json + error handling)
  const cliFlow = execFileSync('node', [CLI, 'flow', 'OrderController.create', '--depth', '5', '--out', out], { encoding: 'utf8' });
  assert.ok(cliFlow.includes('AuditService.onOrderPlaced'));
  const cliImpactJson = JSON.parse(execFileSync('node', [CLI, 'impact', 'SqlOrderRepository.save', '--depth', '5', '--out', out, '--json'], { encoding: 'utf8' }));
  assert.equal(cliImpactJson.direction, 'upstream');
  assert.equal(cliImpactJson.roots[0].label, 'SqlOrderRepository.save');
  assert.throws(() => flow(map, 'NoSuchSymbol'), UnknownSymbolError);
});

test('Phase 2: C# flow resolves _dep fields, implements, and MediatR Send -> IRequestHandler', async () => {
  const { map } = await scanFiles({
    'src/Orders/Contracts.cs': `
      namespace Shop.Orders;
      public record PlaceOrderCommand(string Id);
      public interface IOrderRepository { void Save(string id); }
      public class SqlOrderRepository : IOrderRepository
      {
          public void Save(string id) {}
      }
    `,
    'src/Orders/PlaceOrderHandler.cs': `
      using MediatR;
      namespace Shop.Orders;
      public class PlaceOrderHandler : IRequestHandler<PlaceOrderCommand, bool>
      {
          private readonly IOrderRepository _repo;
          public PlaceOrderHandler(IOrderRepository repo) { _repo = repo; }
          public bool Handle(PlaceOrderCommand cmd)
          {
              _repo.Save(cmd.Id);
              return true;
          }
      }
    `,
    'src/Api/OrdersController.cs': `
      using MediatR;
      using Microsoft.AspNetCore.Mvc;
      namespace Shop.Api;
      [ApiController]
      [Route("api/orders")]
      public class OrdersController : ControllerBase
      {
          private readonly IMediator _mediator;
          public OrdersController(IMediator mediator) { _mediator = mediator; }
          [HttpPost]
          public void Create(string id)
          {
              _mediator.Send(new PlaceOrderCommand(id));
          }
      }
    `,
  });

  const text = renderFlow(flow(map, 'OrdersController.Create', { depth: 5 }));
  assert.ok(text.includes('──sends──▶ mediatr:PlaceOrderCommand'), text);
  assert.ok(text.includes('──handles──▶ PlaceOrderHandler.Handle'), text);
  assert.ok(text.includes('──calls──▶ IOrderRepository.Save'), text);
  assert.ok(text.includes('──impl──▶ SqlOrderRepository.Save'), text);

  const upText = renderFlow(impact(map, 'SqlOrderRepository.Save', { depth: 5 }));
  assert.ok(upText.includes('OrdersController.Create'), upText);
});

test('Phase 2: Dart flow resolves _field and this.dep calls', async () => {
  const { map } = await scanFiles({
    'lib/repo.dart': `
      class OrderRepo {
        void save(String id) {}
      }
    `,
    'lib/service.dart': `
      import 'repo.dart';
      class OrderService {
        final OrderRepo _repo;
        OrderService(this._repo);
        void place(String id) {
          _repo.save(id);
        }
      }
    `,
  });

  const text = renderFlow(flow(map, 'OrderService.place', { depth: 3 }));
  assert.ok(text.includes('──calls──▶ OrderRepo.save'), text);
});

test('01/AC-34: flow and impact stop at the depth, 4 by default', async () => {
  const steps = [0, 1, 2, 3, 4, 5, 6];
  const { out, map } = await scanFiles({
    'src/chain.ts': steps.map((i) => `export function step${i}() { ${i < 6 ? `step${i + 1}();` : ''} }`).join('\n'),
  });
  const reached = (text: string) => steps.filter((i) => text.includes(`step${i} `));
  assert.deepEqual(reached(renderFlow(flow(map, 'step0'))), [0, 1, 2, 3, 4]);
  assert.deepEqual(reached(renderFlow(flow(map, 'step0', { depth: 2 }))), [0, 1, 2]);
  assert.deepEqual(reached(renderFlow(flow(map, 'step0', { depth: 6 }))), steps);
  assert.deepEqual(reached(renderFlow(impact(map, 'step6'))), [2, 3, 4, 5, 6]);
  assert.deepEqual(reached(renderFlow(impact(map, 'step6', { depth: 1 }))), [5, 6]);
  const cli = (...args: string[]) => reached(execFileSync('node', [CLI, ...args, '--out', out], { encoding: 'utf8' }));
  assert.deepEqual(cli('flow', 'step0'), [0, 1, 2, 3, 4]);
  assert.deepEqual(cli('impact', 'step6', '--depth', '3'), [3, 4, 5, 6]);
});
