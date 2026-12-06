import csv
import gzip
import io
import re
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

CLASS = "class in ('202','203','204','205','206','207','208','209','234','278')"
SOURCES = [
    ('universe','pabr-t5kh','pin,zip_code,class,cook_municipality_name,year,row_id',f"{CLASS} and zip_code is not null"),
    ('addresses','3723-97qp','pin,prop_address_full,prop_address_city_name,prop_address_zipcode_1,row_id',"year = 2026 and prop_address_full is not null"),
    ('facts','x54s-btds','pin,char_yrblt,char_bldg_sf,card,row_id',f"year = 2026 and {CLASS}"),
]
PAGE_SIZE = 40000

def read_page(url):
    for attempt in range(4):
        try:
            request = Request(url,headers={'Accept-Encoding':'gzip','User-Agent':'ARR-Hub-public-assessor-import/1.0'})
            with urlopen(request,timeout=70) as response:
                payload = gzip.GzipFile(fileobj=response) if response.headers.get('Content-Encoding') == 'gzip' else response
                return list(csv.DictReader(io.TextIOWrapper(payload,encoding='utf-8-sig')))
        except (TimeoutError, URLError) as error:
            if isinstance(error,HTTPError) and error.code not in (429,500,502,503,504):
                raise
            if attempt == 3:
                raise
            retry = error.headers.get('Retry-After') if isinstance(error,HTTPError) else None
            time.sleep(max(2**(attempt+1),int(retry)) if retry and retry.isdigit() else 2**(attempt+1))

def download(source):
    name, dataset, fields, where = source
    output = Path(name)
    output.mkdir(exist_ok=True)
    if (output/'complete').exists():
        print(f'{name}: already complete',flush=True)
        return
    previous = None
    total = 0
    page = 0
    for file in sorted(output.glob('*.csv')):
        with file.open(newline='') as saved:
            loaded=list(csv.DictReader(saved))
        if loaded:
            previous = (loaded[-1]['pin'], loaded[-1]['row_id'])
            total += len(loaded)
        page += 1
    while True:
        scope = f"({where}) and pin is not null and row_id is not null"
        if previous:
            pin, row_id = previous
            assert re.fullmatch(r'[0-9]{1,14}',pin) and row_id
            safe_row_id = row_id.replace("'", "''")
            scope += f" and (pin > '{pin}' or (pin = '{pin}' and row_id > '{safe_row_id}'))"
        query = urlencode({'$select':fields,'$where':scope,'$order':'pin,row_id','$limit':PAGE_SIZE})
        rows = read_page(f'https://datacatalog.cookcountyil.gov/resource/{dataset}.csv?{query}')
        if not rows:
            break
        cursor = (rows[-1]['pin'],rows[-1]['row_id'])
        if cursor == previous:
            raise RuntimeError(f'{name}: public source cursor did not advance')
        previous = cursor
        page += 1
        temp = output/f'{page:04d}.partial'
        with temp.open('w',newline='',encoding='utf-8') as file:
            writer = csv.DictWriter(file,fieldnames=fields.split(','))
            writer.writeheader()
            writer.writerows(rows)
        temp.replace(temp.with_suffix('.csv'))
        total += len(rows)
        print(f'{name}: {total:,} source rows',flush=True)
        if len(rows) < PAGE_SIZE:
            break
    (output/'complete').write_text(str(total)+'\n')
    print(f'{name}: completed {total:,} rows',flush=True)

if __name__ == '__main__':
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(download,SOURCES))
