.PHONY: develop server test vendor

develop: vendor
	pip3 install -U -e .[develop]

# Bundle the editor and fetch the colour palette (both are not in the repository).
vendor:
	npm install
	npm run build
	mkdir -p tino/static/css/vendor
	curl -sSfLo tino/static/css/vendor/colours.css https://assets.confirm.ch/colours.css

server:
	TINO_AUTH_DISABLED=true TINO_BASE_URL=http://localhost:8000 TINO_SECRET_KEY=develop \
	uvicorn tino:create_app --factory --port 8000 --reload

test:
	pytest
