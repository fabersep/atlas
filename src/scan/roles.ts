import type { FileRecord, ImportRef, RoleTag, SymbolNode } from '../model.js';

/** Closed-vocabulary structural roles inferred deterministically from AST hints, symbols, and imports. */
export const ROLE_TAGS: readonly RoleTag[] = ['http', 'event', 'job', 'db', 'auth', 'ui', 'io'];

const HTTP_PACKAGES = new Set([
  'express', 'fastify', 'koa', 'hono', '@nestjs/platform-express', '@nestjs/platform-fastify',
  'axios', 'got', 'superagent', 'undici', 'node-fetch', 'ky', 'http', 'https', 'node:http', 'node:https',
]);
const EVENT_PACKAGES = new Set([
  'events', 'node:events', '@nestjs/event-emitter', 'eventemitter2', 'eventemitter3', 'rxjs', 'mitt',
  '@nestjs/websockets', 'socket.io', 'ws',
]);
const JOB_PACKAGES = new Set([
  'bull', 'bullmq', '@nestjs/bull', '@nestjs/bullmq', '@nestjs/schedule', 'node-cron', 'cron', 'agenda', 'bree',
  'pg-boss', 'bee-queue', 'amqplib', 'kafkajs',
]);
const DB_PACKAGES = new Set([
  'typeorm', '@nestjs/typeorm', 'prisma', '@prisma/client', 'kysely', 'drizzle-orm', 'knex', 'pg',
  'mysql', 'mysql2', 'sqlite3', 'better-sqlite3', 'mongodb', 'mongoose', 'sequelize', '@mikro-orm/core',
  'ioredis', 'redis', 'slonik', 'objection',
]);
const AUTH_PACKAGES = new Set([
  'passport', '@nestjs/passport', '@nestjs/jwt', 'jsonwebtoken', 'bcrypt', 'bcryptjs', 'argon2',
  'openid-client', 'oauth4webapi', 'jose', 'next-auth', 'lucia', 'arctic', 'oslo',
]);
const UI_PACKAGES = new Set([
  'react', 'react-dom', 'preact', 'solid-js', 'vue', '@angular/core', 'svelte', 'next', 'flutter',
]);
const IO_PACKAGES = new Set([
  'fs', 'node:fs', 'fs/promises', 'node:fs/promises', 'stream', 'node:stream', 'child_process', 'node:child_process',
  'sharp', 'fluent-ffmpeg', 'multer', 'archiver', 'tar', 'zlib', 'node:zlib', 'readline', 'node:readline',
]);

const HTTP_NS_PREFIXES = ['Microsoft.AspNetCore.Mvc', 'Microsoft.AspNetCore.Http', 'System.Net.Http'];
const EVENT_NS_PREFIXES = ['MediatR', 'MassTransit'];
const JOB_NS_PREFIXES = ['Hangfire', 'Quartz', 'Microsoft.Extensions.Hosting'];
const DB_NS_PREFIXES = ['Microsoft.EntityFrameworkCore', 'Dapper', 'Npgsql', 'System.Data', 'MongoDB.Driver', 'StackExchange.Redis'];
const AUTH_NS_PREFIXES = ['Microsoft.AspNetCore.Authorization', 'Microsoft.AspNetCore.Authentication', 'Microsoft.AspNetCore.Identity', 'System.Security.Claims'];
const IO_NS_PREFIXES = ['System.IO'];

const AUTH_EXCEPTION = /(Unauthorized|Forbidden|Authentication|Unauthenticated|InvalidToken|InvalidCredentials)/i;
const HTTP_ENTRYPOINT = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ALL|route:)/;

function matchesPrefix(specifier: string, prefixes: string[]): boolean {
  return prefixes.some((p) => specifier === p || specifier.startsWith(`${p}.`));
}

function rolesFromImport(imp: ImportRef, roles: Set<RoleTag>): void {
  const pkg = imp.package ?? imp.specifier;
  const spec = imp.specifier;
  if (HTTP_PACKAGES.has(pkg) || HTTP_PACKAGES.has(spec) || matchesPrefix(spec, HTTP_NS_PREFIXES)) roles.add('http');
  if (EVENT_PACKAGES.has(pkg) || EVENT_PACKAGES.has(spec) || matchesPrefix(spec, EVENT_NS_PREFIXES)) roles.add('event');
  if (JOB_PACKAGES.has(pkg) || JOB_PACKAGES.has(spec) || matchesPrefix(spec, JOB_NS_PREFIXES)) roles.add('job');
  if (DB_PACKAGES.has(pkg) || DB_PACKAGES.has(spec) || matchesPrefix(spec, DB_NS_PREFIXES)) roles.add('db');
  if (AUTH_PACKAGES.has(pkg) || AUTH_PACKAGES.has(spec) || matchesPrefix(spec, AUTH_NS_PREFIXES)) roles.add('auth');
  if (UI_PACKAGES.has(pkg) || UI_PACKAGES.has(spec)) roles.add('ui');
  if (IO_PACKAGES.has(pkg) || IO_PACKAGES.has(spec) || matchesPrefix(spec, IO_NS_PREFIXES)) roles.add('io');
}

function rolesFromSymbols(symbols: SymbolNode[], roles: Set<RoleTag>): void {
  for (const s of symbols) {
    if (s.lifecycle) roles.add('ui');
    for (const ep of s.entrypoints ?? []) {
      if (HTTP_ENTRYPOINT.test(ep)) roles.add('http');
      else if (ep.startsWith('event:')) roles.add('event');
      else if (ep.startsWith('job:') || ep.startsWith('cron:')) roles.add('job');
    }
    for (const err of s.throws ?? []) {
      if (AUTH_EXCEPTION.test(err)) roles.add('auth');
    }
    if (s.members?.length) rolesFromSymbols(s.members, roles);
  }
}

/** Deterministic closed-vocabulary roles for a file, sorted in canonical `ROLE_TAGS` order. */
export function inferFileRoles(record: FileRecord, astRoles?: readonly RoleTag[]): RoleTag[] {
  const roles = new Set<RoleTag>(astRoles ?? []);
  for (const imp of record.imports) rolesFromImport(imp, roles);
  rolesFromSymbols(record.symbols, roles);
  return ROLE_TAGS.filter((tag) => roles.has(tag));
}
