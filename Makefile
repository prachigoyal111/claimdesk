.PHONY: install reset dev api customer ops

install:
	cd services/api && ./venv/bin/pip install -r requirements.txt
	cd apps/customer && npm install
	cd apps/ops && npm install

reset:
	cd services/api && ./venv/bin/python -c "from app.seed import seed_db; print(seed_db())"

api:
	cd services/api && ./venv/bin/uvicorn app.main:app --port 8000

customer:
	cd apps/customer && npm run dev

ops:
	cd apps/ops && npm run dev

# starts all three at once
dev:
	(make api &) && (make customer &) && (make ops &) && echo "customer:3000 ops:3001 api:8000"
