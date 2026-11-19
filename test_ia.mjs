

const archiveUrl = 'https://archive.org';
const title = 'Five Run Away Together';
const cleanTitle = title.split(/[-(:]/)[0].trim();

async function check() {
    let query = `title:(${encodeURIComponent(cleanTitle)}) AND mediatype:texts`;
    let searchRes = await fetch(`${archiveUrl}/advancedsearch.php?q=${query}&fl[]=identifier,access-restricted-item,language&output=json&rows=10`);
    let searchData = await searchRes.json();
    
    let restrictedIdentifier = null;

    if (searchData.response?.docs?.length > 0) {
      for (const doc of searchData.response.docs) {
        let isEnglish = true;
        if (doc.language) {
          if (Array.isArray(doc.language)) {
            isEnglish = doc.language.some(lang => lang.toLowerCase().includes('eng'));
          } else if (typeof doc.language === 'string') {
            isEnglish = doc.language.toLowerCase().includes('eng');
          }
        }
        
        console.log("Checking doc:", doc.identifier, "isEnglish:", isEnglish, "restricted:", doc['access-restricted-item']);
        if (!isEnglish) continue;

        if (doc['access-restricted-item'] === true || doc['access-restricted-item'] === 'true') {
          if (!restrictedIdentifier) {
            restrictedIdentifier = doc.identifier;
            console.log("Found restricted:", restrictedIdentifier);
          }
          continue;
        }

        const metaCheck = await fetch(`${archiveUrl}/metadata/${doc.identifier}`);
        const metaCheckData = await metaCheck.json();
        const hasPdf = metaCheckData.files?.some(f => f.name.toLowerCase().endsWith('.pdf'));
        console.log("hasPdf:", hasPdf, "for doc:", doc.identifier);
        if (hasPdf) {
          console.log("Returning available:", doc.identifier);
          return { isAvailable: true, identifier: doc.identifier }; 
        }
      }
    }
    
    if (restrictedIdentifier) {
      console.log("Returning restricted:", restrictedIdentifier);
      return { isRestricted: true, identifier: restrictedIdentifier };
    }

    console.log("Returning false");
    return { isAvailable: false };
}

check().catch(console.error);
