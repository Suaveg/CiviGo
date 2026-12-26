{
  "schemaVersion": 1,
  "defaultRegion": "klodzki",
  "regions": [
    {
      "id": "klodzki",
      "name": "Powiat Kłodzki",
      "voivodeship": "dolnośląskie",
      "teryt": "0208",
      "countyCode": "PKL",
      "enabled": true,
      "dataBase": "./data",
      "policeUrl": "https://klodzko.policja.gov.pl/",
      "map": {
        "center": [
          50.435,
          16.652
        ],
        "zoom": 10,
        "bounds": [
          [
            50.09,
            16.2
          ],
          [
            50.72,
            17.05
          ]
        ]
      },
      "defaults": {
        "resident": [
          "MNR",
          "PKL"
        ],
        "tourist": [
          "PKL",
          "BYS",
          "DUS",
          "GKL",
          "MKL",
          "KUD",
          "LAD",
          "LEW",
          "MIE",
          "GNR",
          "MNR",
          "POL",
          "RAD",
          "STR",
          "SZC"
        ]
      },
      "defaultAirStation": "MKL",
      "airStationMap": {
        "MNR": "MNR",
        "GNR": "MNR",
        "RAD": "MNR",
        "DUS": "DUS",
        "SZC": "DUS",
        "LEW": "DUS",
        "LEN": "DUS",
        "KUD": "DUS",
        "POL": "DUS",
        "MKL": "MKL",
        "GKL": "MKL",
        "BYS": "MKL",
        "LAD": "MKL",
        "STR": "MKL",
        "MIE": "MKL",
        "PKL": "MKL"
      },
      "roadsGeo": {
        "dkdw": "roads-dk-dw.geojson",
        "mnr": "roads-mnr.geojson",
        "gnr": "roads-gnr.geojson",
        "boundaries": "boundaries-klodzko.geojson",
        "solectwa": "solectwa-gnr.json"
      },
      "jst": [
        {
          "code": "PKL",
          "name": "Starostwo Powiatowe",
          "shortName": "Starostwo Pow.",
          "type": "powiat"
        },
        {
          "code": "MNR",
          "name": "Miasto Nowa Ruda",
          "shortName": "M. Nowa Ruda",
          "type": "miasto"
        },
        {
          "code": "GNR",
          "name": "Gmina Nowa Ruda",
          "shortName": "Gm. Nowa Ruda",
          "type": "gmina"
        },
        {
          "code": "RAD",
          "name": "Gmina Radków",
          "shortName": "Radków",
          "type": "gmina"
        },
        {
          "code": "MKL",
          "name": "Miasto Kłodzko",
          "shortName": "M. Kłodzko",
          "type": "miasto"
        },
        {
          "code": "GKL",
          "name": "Gmina Kłodzko",
          "shortName": "Gm. Kłodzko",
          "type": "gmina"
        },
        {
          "code": "BYS",
          "name": "Gmina Bystrzyca Kłodzka",
          "shortName": "Bystrzyca Kł.",
          "type": "gmina"
        },
        {
          "code": "DUS",
          "name": "Miasto Duszniki-Zdrój",
          "shortName": "Duszniki-Zdrój",
          "type": "miasto"
        },
        {
          "code": "KUD",
          "name": "Miasto Kudowa-Zdrój",
          "shortName": "Kudowa-Zdrój",
          "type": "miasto"
        },
        {
          "code": "LAD",
          "name": "Gmina Lądek-Zdrój",
          "shortName": "Lądek-Zdrój",
          "type": "gmina"
        },
        {
          "code": "LEW",
          "name": "Gmina Lewin Kłodzki",
          "shortName": "Lewin Kłodzki",
          "type": "gmina"
        },
        {
          "code": "MIE",
          "name": "Gmina Międzylesie",
          "shortName": "Międzylesie",
          "type": "gmina"
        },
        {
          "code": "POL",
          "name": "Miasto Polanica-Zdrój",
          "shortName": "Polanica-Zdrój",
          "type": "miasto"
        },
        {
          "code": "STR",
          "name": "Gmina Stronie Śląskie",
          "shortName": "Stronie Śl.",
          "type": "gmina"
        },
        {
          "code": "SZC",
          "name": "Gmina Szczytna",
          "shortName": "Szczytna",
          "type": "gmina"
        }
      ]
    }
  ]
}
