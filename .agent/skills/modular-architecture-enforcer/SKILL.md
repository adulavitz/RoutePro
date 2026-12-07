---
name: modular-architecture-enforcer
description: 'Enforce clean modular architecture on every code change — one responsibility per file, explicit contracts and DTOs across module boundaries, no hidden state or disk re-reads, and modules that stay portable. Use when adding a feature, refactoring, creating a module, or when the user asks to keep it modular, apply clean architecture, avoid coupling, extract a module, or prevent spaghetti code.'
---

## Modular Architecture Enforcer

Ensure every code modification, new feature, or module follows clean architecture standards, preventing tightly coupled spaghetti code and ensuring high portability.

## Core Rules for Code Generation

## 1. Single Responsibility Principle: 
Each file, module, or function must have one clear, well-defined purpose. Separate business logic, state management, and external integration layers.

## 2. Explicit Contracts & DTOs: 
Data structures passing across module boundaries (such as backend-to-frontend or pre-pass to AI handlers) must use explicit structs deriving standard traits (Clone, Serialize, Deserialize) rather than ad-hoc or tightly coupled parameters.

## 3. Zero Hidden State / Disk Re-Reads: 
Pass data explicitly via function parameters or cached memory structures rather than letting sub-components secretly re-read files or query global state.

## 4. Portability First: 
Structure code so individual modules can be easily understood, tested, or extracted into standalone utility packages.

## 5. Concise Summary Output: 
After writing or modifying code, provide a brief summary outlining the module breakdown and how data flows between them.
