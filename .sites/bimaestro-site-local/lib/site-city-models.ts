// Discovery only. These coarse bounds suggest catalogues, never a building
// match, a verified tile or a right to reuse an individual texture.
export function cityModels([lon, lat]: number[]) {
  if (lon >= 4.675 && lon <= 5.071 && lat >= 45.54 && lat <= 45.95)
    return [
      {
        label: 'Lyon · bâtiments CityGML 2018',
        url: 'https://data.grandlyon.com/portail/fr/jeux-de-donnees/maquettes-3d-texturees-2018-communes-metropole-lyon',
      },
      {
        label: 'Lyon · photomaillage 3D Tiles 2023',
        url: 'https://data.grandlyon.com/portail/fr/jeux-de-donnees/photomaillage-3d-de-la-metropole-de-lyon/info',
      },
    ];
  if (lon >= 7.48 && lon <= 7.92 && lat >= 48.37 && lat <= 48.76)
    return [
      {
        label: 'Strasbourg · bâtiments OBJ texturés 2022',
        url: 'https://data.strasbourg.eu/explore/dataset/odata3d_maquette_2022/custom/',
      },
    ];
  if (lon >= 2.22 && lon <= 2.48 && lat >= 48.81 && lat <= 48.91)
    return [
      {
        label: 'Paris · volumes bâtis sans photos de façade',
        url: 'https://www.data.gouv.fr/datasets/volumes-batis',
      },
    ];
  return [];
}
