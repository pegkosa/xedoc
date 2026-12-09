/** Exercise the approved row disclosure, or the archived build's native details. */
export async function expandMcp(page,kind='tool'){
 const compact=page.locator('[data-mcp-action=toggle]').first();
 if(await compact.count()){if(await compact.getAttribute('aria-expanded')!=='true')await compact.click();}
 else{const details=page.locator('details').nth(kind==='resource'?1:0);if(!await details.evaluate(node=>node.open))await details.locator('summary').click();}
 await page.locator(`[data-mcp-action=${kind}]`).first().waitFor({state:'visible'});
}
