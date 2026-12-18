Write-Host "Starting E-Jeep Tracker local server at http://localhost:8080 ..." -ForegroundColor Cyan
Write-Host "Live Map:      http://localhost:8080/index.html" -ForegroundColor White
Write-Host "Rider Tracker: http://localhost:8080/rider.html" -ForegroundColor White
python -m http.server 8080
