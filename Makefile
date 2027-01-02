.PHONY: help check unit e2e build dev deploy clean

help: ## List available targets
	@grep -E '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  \033[36m%-10s\033[0m %s\n", $$1, $$2}'

check: ## Typecheck + unit tests + build (pre-commit gate)
	npm run typecheck
	npm test
	npm run build

unit: ## Unit tests (Vitest, no browser required)
	npm test

e2e: ## Browser tests (Playwright Chromium)
	npm run test:e2e

build: ## copy-licenses, tsc --noEmit, vite build
	npm run build

dev: ## Vite dev server on :5173
	npm run dev

deploy: ## Deploy to Cloudflare Workers
	npm run deploy

play-seeds: ## Write the play-review seed files to .tmp/play-seeds
	node --experimental-strip-types scripts/play-seeds.mjs .tmp/play-seeds

clean: ## Remove build output (never node_modules)
	rm -rf dist .vite
