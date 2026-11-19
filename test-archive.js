const archiveUrl = 'https://archive.org';
let query = `title:(The To All the Boys) AND mediatype:texts`;
fetch(`${archiveUrl}/advancedsearch.php?q=${query}&fl[]=identifier,title,access-restricted-item,language&output=json&rows=3`)
  .then(res => res.json())
  .then(data => console.log(JSON.stringify(data.response.docs, null, 2)))
  .catch(console.error);
