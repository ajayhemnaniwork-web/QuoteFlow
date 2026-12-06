function words(value) {
  return new Set(String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1));
}

export function catalogItemMatches(requestItem, catalogItem) {
  const requestedText = `${requestItem.package_name || ''} ${requestItem.scope_description || ''}`.trim();
  const catalogText = `${catalogItem.item_name || ''} ${catalogItem.description || ''}`.trim();
  if (!requestedText || !catalogText) return false;
  const requestedWords = words(requestedText);
  const catalogWords = words(catalogText);
  if ([...requestedWords].some((word) => catalogWords.has(word) && word.length > 3)) return true;
  const overlap = [...requestedWords].filter((word) => catalogWords.has(word)).length;
  const minimumSize = Math.min(requestedWords.size, catalogWords.size);
  return minimumSize > 0 && overlap >= Math.ceil(minimumSize / 2);
}

export function serviceAreaCoversProject(region, projectLocation) {
  const regionWords = words(region);
  const projectWords = words(projectLocation);
  return regionWords.size > 0 && [...regionWords].every((word) => projectWords.has(word));
}

export function supplierMatchSummary(profile, catalogItems, serviceAreas, requestItems, projectLocation) {
  if (!profile.is_discoverable || !projectLocation
    || !serviceAreas.some((area) => serviceAreaCoversProject(area, projectLocation))) return null;
  const matchedItems = requestItems.filter((requestItem) =>
    catalogItems.some((catalogItem) => catalogItemMatches(requestItem, catalogItem))
  );
  if (!matchedItems.length) return null;
  return { matched_item_count: matchedItems.length };
}
