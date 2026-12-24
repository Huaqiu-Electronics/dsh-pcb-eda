## Support mutiple files in 3D printing and CNC , and get the price in the workbench

## The steps on their website

1. Login to the website:

https://www.hq3dp.cn/?token=8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309

###  The sequence of the calls on uploading files and get price:

#### 3D printing

curl --url ^"https://www.hq3dp.cn/hq3dp/customer/upload/file^" ^
  -H ^"Accept: */*^" ^
  -H ^"Accept-Language: en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7^" ^
  -H ^"Cache-Control: no-cache^" ^
  -H ^"Connection: keep-alive^" ^
  -H ^"Content-Type: multipart/form-data; boundary=----WebKitFormBoundaryewLQmrPEQPT7i6C5^" ^
  -b ^"localToken=JKVnnsjPMUPh92xcQjsC8rz5B1Fb0kWvdNq+OMURGaal/N0QEppIY1UrymdwU7j0ZLtv6y9LW19S/q559zuBmdtcW5bDS3Ajpi1KMU1NP3B3Xrm9hjw1mt+OutGCB8zlSWFnKE5PqZGeNuJ9gwGj+e+G9CSwOa02ALhYSG2SKyFd8srnEtgBnMFX7l9uML0GXVcRYmk8DLfSKlt/VX/3tIOiWNruxVfhV0pZD+pyW2ZVEyFeM45wAQCpvJ4Ko918; auth_token=8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"Origin: https://www.hq3dp.cn^" ^
  -H ^"Pragma: no-cache^" ^
  -H ^"Referer: https://www.hq3dp.cn/quote?initDataId=1320821242512543834^" ^
  -H ^"Sec-Fetch-Dest: empty^" ^
  -H ^"Sec-Fetch-Mode: cors^" ^
  -H ^"Sec-Fetch-Site: same-origin^" ^
  -H ^"User-Agent: Mozilla/5.0 ^(Windows NT 10.0; Win64; x64^) AppleWebKit/537.36 ^(KHTML, like Gecko^) Chrome/159.0.0.0 Safari/537.36^" ^
  -H ^"authorization: 8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"sec-ch-ua: ^\^"Google Chrome^\^";v=^\^"159^\^", ^\^"Not/A^)Brand^\^";v=^\^"8^\^", ^\^"Chromium^\^";v=^\^"159^\^"^" ^
  -H ^"sec-ch-ua-mobile: ?0^" ^
  -H ^"sec-ch-ua-platform: ^\^"Windows^\^"^" ^
  --data-raw ^"------WebKitFormBoundaryewLQmrPEQPT7i6C5^

Content-Disposition: form-data; name=^\^"file^\^"; filename=^\^"Body-1.STL^\^"^

Content-Type: application/octet-stream^

^

^

------WebKitFormBoundaryewLQmrPEQPT7i6C5^

Content-Disposition: form-data; name=^\^"fileBizType^\^"^

^

cust_3D_model^

------WebKitFormBoundaryewLQmrPEQPT7i6C5--^

^"
{
	"errInfo":null,
	"result":{
		"fileId":"dplPNxXzjji16W220CgVIm",
		"fileName":"wKgzE2sqSeGAGa7vAAce_ICGSJM247.wKgzE2sqSeGAGa7vAAce_ICGSJM247.STL",
		"fileSize":"466684",
		"fileUrl":null,
		"originalFileName":"Body-1.STL"
	},
	"retCode":0,
	"retMsg":null
}

curl --url ^"https://www.hq3dp.cn/hq3dp/customer/file/updateParse?fileId=dplPNxXzjji16W220CgVIm^" ^
  -H ^"Accept: */*^" ^
  -H ^"Accept-Language: en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7^" ^
  -H ^"Cache-Control: no-cache^" ^
  -H ^"Connection: keep-alive^" ^
  -b ^"localToken=JKVnnsjPMUPh92xcQjsC8rz5B1Fb0kWvdNq+OMURGaal/N0QEppIY1UrymdwU7j0ZLtv6y9LW19S/q559zuBmdtcW5bDS3Ajpi1KMU1NP3B3Xrm9hjw1mt+OutGCB8zlSWFnKE5PqZGeNuJ9gwGj+e+G9CSwOa02ALhYSG2SKyFd8srnEtgBnMFX7l9uML0GXVcRYmk8DLfSKlt/VX/3tIOiWNruxVfhV0pZD+pyW2ZVEyFeM45wAQCpvJ4Ko918; auth_token=8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"Pragma: no-cache^" ^
  -H ^"Referer: https://www.hq3dp.cn/quote?initDataId=1320821242512543834^" ^
  -H ^"Sec-Fetch-Dest: empty^" ^
  -H ^"Sec-Fetch-Mode: cors^" ^
  -H ^"Sec-Fetch-Site: same-origin^" ^
  -H ^"User-Agent: Mozilla/5.0 ^(Windows NT 10.0; Win64; x64^) AppleWebKit/537.36 ^(KHTML, like Gecko^) Chrome/159.0.0.0 Safari/537.36^" ^
  -H ^"authorization: 8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"sec-ch-ua: ^\^"Google Chrome^\^";v=^\^"159^\^", ^\^"Not/A^)Brand^\^";v=^\^"8^\^", ^\^"Chromium^\^";v=^\^"159^\^"^" ^
  -H ^"sec-ch-ua-mobile: ?0^" ^
  -H ^"sec-ch-ua-platform: ^\^"Windows^\^"^"


{
	"errInfo":null,
	"result":{
		"bizModuleType":1,
		"cTime":"2026-12-24 18:34:18",
		"currentSysTime":"2026-12-24 18:34:56",
		"fileId":"dplPNxXzjji16W220CgVIm",
		"fileName":"Body-1.STL",
		"hqId":"6215935",
		"id":"1320821807799865362",
		"previewerImageId":"cBzss020Vcf0GK7YsgPszc",
		"previewerImageUrl":null,
		"previewerTaskId":"ab36bd7e-e1f2-4bd3-bce4-06c7dc97f699",
		"productHeight":"3.48",
		"productLength":"15.69",
		"productSurfaceArea":"621.98",
		"productVolume":"83.24",
		"productWidth":"9.76",
		"uTime":"2026-12-24 18:34:56"
	},
	"retCode":0,
	"retMsg":null
}

curl --url ^"https://www.hq3dp.cn/hq3dp/customer/calcPrice/getParamTemplate^" ^
  -H ^"Accept-Language: en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7^" ^
  -H ^"Cache-Control: no-cache^" ^
  -H ^"Connection: keep-alive^" ^
  -b ^"localToken=JKVnnsjPMUPh92xcQjsC8rz5B1Fb0kWvdNq+OMURGaal/N0QEppIY1UrymdwU7j0ZLtv6y9LW19S/q559zuBmdtcW5bDS3Ajpi1KMU1NP3B3Xrm9hjw1mt+OutGCB8zlSWFnKE5PqZGeNuJ9gwGj+e+G9CSwOa02ALhYSG2SKyFd8srnEtgBnMFX7l9uML0GXVcRYmk8DLfSKlt/VX/3tIOiWNruxVfhV0pZD+pyW2ZVEyFeM45wAQCpvJ4Ko918; auth_token=8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"Origin: https://www.hq3dp.cn^" ^
  -H ^"Pragma: no-cache^" ^
  -H ^"Referer: https://www.hq3dp.cn/quote?initDataId=1320821242512543834^" ^
  -H ^"Sec-Fetch-Dest: empty^" ^
  -H ^"Sec-Fetch-Mode: cors^" ^
  -H ^"Sec-Fetch-Site: same-origin^" ^
  -H ^"User-Agent: Mozilla/5.0 ^(Windows NT 10.0; Win64; x64^) AppleWebKit/537.36 ^(KHTML, like Gecko^) Chrome/159.0.0.0 Safari/537.36^" ^
  -H ^"accept: application/json^" ^
  -H ^"authorization: 8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"content-type: application/json^" ^
  -H ^"sec-ch-ua: ^\^"Google Chrome^\^";v=^\^"159^\^", ^\^"Not/A^)Brand^\^";v=^\^"8^\^", ^\^"Chromium^\^";v=^\^"159^\^"^" ^
  -H ^"sec-ch-ua-mobile: ?0^" ^
  -H ^"sec-ch-ua-platform: ^\^"Windows^\^"^" ^
  --data-raw ^"^{^\^"reqChannelCode^\^":^\^"web^\^",^\^"bizModuleType^\^":1^}^"


{
	"errInfo":null,
	"result":{
		"materialColor":"白色",
		"materialColorId":"1301241140619517954",
		"materialId":"1301241140376248401",
		"materialName":"HQ 9660",
		"materialTypeCode":"sz",
		"materialTypeId":"1287384326534602759",
		"materialTypeName":"树脂",
		"materialVersion":8,
		"orderItemQtyLimit":5000,
		"orderLimitDescription":null,
		"overDailyOrderWeightFlag":0,
		"processList":[
			{
				"defaultOptionId":"1287530180092362831",
				"defaultPropertyId":"1287530180100751404",
				"processId":"3",
				"processName":"打磨",
				"valueDesc":"打磨-粗磨"
			}
		]
	},
	"retCode":0,
	"retMsg":null
}

curl --url ^"https://www.hq3dp.cn/hq3dp/customer/file/queryPage^" ^
  -H ^"Accept-Language: en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7^" ^
  -H ^"Cache-Control: no-cache^" ^
  -H ^"Connection: keep-alive^" ^
  -b ^"localToken=JKVnnsjPMUPh92xcQjsC8rz5B1Fb0kWvdNq+OMURGaal/N0QEppIY1UrymdwU7j0ZLtv6y9LW19S/q559zuBmdtcW5bDS3Ajpi1KMU1NP3B3Xrm9hjw1mt+OutGCB8zlSWFnKE5PqZGeNuJ9gwGj+e+G9CSwOa02ALhYSG2SKyFd8srnEtgBnMFX7l9uML0GXVcRYmk8DLfSKlt/VX/3tIOiWNruxVfhV0pZD+pyW2ZVEyFeM45wAQCpvJ4Ko918; auth_token=8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"Origin: https://www.hq3dp.cn^" ^
  -H ^"Pragma: no-cache^" ^
  -H ^"Referer: https://www.hq3dp.cn/quote?initDataId=1320821242512543834^" ^
  -H ^"Sec-Fetch-Dest: empty^" ^
  -H ^"Sec-Fetch-Mode: cors^" ^
  -H ^"Sec-Fetch-Site: same-origin^" ^
  -H ^"User-Agent: Mozilla/5.0 ^(Windows NT 10.0; Win64; x64^) AppleWebKit/537.36 ^(KHTML, like Gecko^) Chrome/159.0.0.0 Safari/537.36^" ^
  -H ^"accept: application/json^" ^
  -H ^"authorization: 8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"content-type: application/json^" ^
  -H ^"sec-ch-ua: ^\^"Google Chrome^\^";v=^\^"159^\^", ^\^"Not/A^)Brand^\^";v=^\^"8^\^", ^\^"Chromium^\^";v=^\^"159^\^"^" ^
  -H ^"sec-ch-ua-mobile: ?0^" ^
  -H ^"sec-ch-ua-platform: ^\^"Windows^\^"^" ^
  --data-raw ^"^{^\^"reqChannelCode^\^":^\^"web^\^",^\^"bizModuleType^\^":1,^\^"counted^\^":true,^\^"pageNum^\^":1,^\^"pageSize^\^":10^}^"

{
	"errInfo":null,
	"page":{
		"counted":true,
		"pageNum":1,
		"pageSize":10,
		"pages":1,
		"total":3
	},
	"result":[
		{
			"bizModuleType":1,
			"cTime":"2026-12-24 18:34:18",
			"currentSysTime":"2026-12-24 18:34:57",
			"fileId":"dplPNxXzjji16W220CgVIm",
			"fileName":"Body-1.STL",
			"hqId":"6215935",
			"id":"1320821807799865362",
			"previewerImageId":"cBzss020Vcf0GK7YsgPszc",
			"previewerImageUrl":"https://file1.huaqiu.com/web3/M00/83/E0/wKgzfmsqSeKAC0PfAAEo4zc5WpY197.png",
			"previewerTaskId":"ab36bd7e-e1f2-4bd3-bce4-06c7dc97f699",
			"productHeight":"3.48",
			"productLength":"15.69",
			"productSurfaceArea":"621.98",
			"productVolume":"83.24",
			"productWidth":"9.76",
			"uTime":"2026-12-24 18:34:56"
		},
		{
			"bizModuleType":1,
			"cTime":"2026-12-24 18:31:04",
			"currentSysTime":"2026-12-24 18:34:57",
			"fileId":"a2h3fT4KZkEFDpEoTZnyNi",
			"fileName":"Body-ewfewfwe.STL",
			"hqId":"6215935",
			"id":"1320820995006664784",
			"previewerImageId":"byK8aJkCrcZFiH6RKEgZEV",
			"previewerImageUrl":"https://file1.huaqiu.com/web3/M00/83/E0/wKgzfmsqSeKAC0PfAAEo4zc5WpY197.png",
			"previewerTaskId":"fb13fd37-3cae-4c05-bf99-927ac0bb7ab3",
			"productHeight":"3.48",
			"productLength":"15.69",
			"productSurfaceArea":"621.98",
			"productVolume":"83.24",
			"productWidth":"9.76",
			"uTime":"2026-12-24 18:31:11"
		},
		{
			"bizModuleType":1,
			"cTime":"2026-12-09 19:00:49",
			"currentSysTime":"2026-12-24 18:34:57",
			"fileId":"cmLYUfX0NaIGAMOR4fOVR7",
			"fileName":"complex_hierarchy.stl",
			"hqId":"6215935",
			"id":"1315392663108718628",
			"previewerImageId":"bNT0srVcVkQyoFWtcLd2mV",
			"previewerImageUrl":"https://file1.huaqiu.com/web3/M00/80/1D/wKgzfmsZNOSAGQW3AAHonLVNnAo153.png",
			"previewerTaskId":"e8e8950a-102d-4710-8bc8-9eb9f4bde192",
			"productHeight":"1.74",
			"productLength":"10.06",
			"productSurfaceArea":"311.48",
			"productVolume":"22.09",
			"productWidth":"8",
			"uTime":"2026-12-09 19:00:54"
		}
	],
	"retCode":0,
	"retMsg":null
}

curl --url ^"https://www.hq3dp.cn/hq3dp/customer/calcPrice/getPrice^" ^
  -H ^"Accept-Language: en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7^" ^
  -H ^"Cache-Control: no-cache^" ^
  -H ^"Connection: keep-alive^" ^
  -b ^"localToken=JKVnnsjPMUPh92xcQjsC8rz5B1Fb0kWvdNq+OMURGaal/N0QEppIY1UrymdwU7j0ZLtv6y9LW19S/q559zuBmdtcW5bDS3Ajpi1KMU1NP3B3Xrm9hjw1mt+OutGCB8zlSWFnKE5PqZGeNuJ9gwGj+e+G9CSwOa02ALhYSG2SKyFd8srnEtgBnMFX7l9uML0GXVcRYmk8DLfSKlt/VX/3tIOiWNruxVfhV0pZD+pyW2ZVEyFeM45wAQCpvJ4Ko918; auth_token=8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"Origin: https://www.hq3dp.cn^" ^
  -H ^"Pragma: no-cache^" ^
  -H ^"Referer: https://www.hq3dp.cn/quote?initDataId=1320821242512543834^" ^
  -H ^"Sec-Fetch-Dest: empty^" ^
  -H ^"Sec-Fetch-Mode: cors^" ^
  -H ^"Sec-Fetch-Site: same-origin^" ^
  -H ^"User-Agent: Mozilla/5.0 ^(Windows NT 10.0; Win64; x64^) AppleWebKit/537.36 ^(KHTML, like Gecko^) Chrome/159.0.0.0 Safari/537.36^" ^
  -H ^"accept: application/json^" ^
  -H ^"authorization: 8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"content-type: application/json^" ^
  -H ^"sec-ch-ua: ^\^"Google Chrome^\^";v=^\^"159^\^", ^\^"Not/A^)Brand^\^";v=^\^"8^\^", ^\^"Chromium^\^";v=^\^"159^\^"^" ^
  -H ^"sec-ch-ua-mobile: ?0^" ^
  -H ^"sec-ch-ua-platform: ^\^"Windows^\^"^" ^
  --data-raw ^"^{^\^"reqChannelCode^\^":^\^"web^\^",^\^"calcPriceSceneCode^\^":^\^"offerPrice^\^",^\^"bizModuleType^\^":1,^\^"calcItemList^\^":^[^{^\^"orderItemId^\^":1798108457918002,^\^"quantity^\^":1,^\^"productName^\^":^\^"Body-1.STL^\^",^\^"productFileId^\^":^\^"dplPNxXzjji16W220CgVIm^\^",^\^"calcProduct^\^":^{^\^"materialId^\^":^\^"1301241140376248401^\^",^\^"materialColorId^\^":^\^"1301241140619517954^\^",^\^"materialColor^\^":^\^"^ ^ ^\^",^\^"productWidth^\^":^\^"9.76^\^",^\^"productLength^\^":^\^"15.69^\^",^\^"productHeight^\^":^\^"3.48^\^",^\^"productVolume^\^":^\^"83.24^\^",^\^"productSurfaceArea^\^":^\^"621.98^\^",^\^"calcProductParamList^\^":^[^{^\^"id^\^":^\^"1287530180092362831^\^",^\^"processId^\^":^\^"3^\^",^\^"processCode^\^":^\^"^\^",^\^"propertyTypeCode^\^":^\^"^\^",^\^"propertyValueCode^\^":^\^"^\^",^\^"propertyValueName^\^":^\^"^ ^ -^ ^ ^\^",^\^"processOptionId^\^":^\^"1287530180092362831^\^",^\^"processPropertyId^\^":^\^"1287530180100751404^\^",^\^"parentId^\^":^\^"1287530180092362831^\^",^\^"processVersion^\^":1,^\^"parentType^\^":1,^\^"propertyTypeName^\^":^\^"^ ^ ^\^",^\^"value^\^":^\^"^\^"^}^]^}^}^],^\^"deliveryTimeType^\^":^\^"1^\^",^\^"couponList^\^":^[^]^}^"

  {
	"errInfo":null,
	"result":{
		"calcPriceItemList":[
			{
				"deliveryCategory":1,
				"deliveryTimeId":"1320437523406655493",
				"deliveryTimeNum":72,
				"deliveryTimeType":"1",
				"feeList":[
					{
						"feeAmount":"39.156096",
						"feeDetailList":null,
						"feeName":"材料费",
						"feeType":1,
						"promotionDesc":null
					},
					{
						"feeAmount":"0",
						"feeDetailList":null,
						"feeName":"工程费",
						"feeType":3,
						"promotionDesc":"平台限时全免"
					},
					{
						"feeAmount":"0",
						"feeDetailList":[
							{
								"feeAmount":"0",
								"feeDetailType":1,
								"feeName":"打磨"
							}
						],
						"feeName":"表面处理费",
						"feeType":2,
						"promotionDesc":null
					}
				],
				"orderItemId":"1798108457918002",
				"productAmount":"39.16",
				"productUnitPrice":"39.16",
				"productVolumeWeight":null,
				"productWeight":"93.2288",
				"productionType":1,
				"productionTypeList":[
					{
						"feeAmt":"39.16",
						"productionType":1,
						"productionTypeName":"样品"
					},
					{
						"feeAmt":"37.29152",
						"productionType":2,
						"productionTypeName":"批量"
					}
				],
				"productionTypeName":"样品",
				"quantity":1,
				"quoteType":1,
				"surfaceList":[
					"打磨-粗磨"
				]
			}
		],
		"cartonWeight":null,
		"couponVoList":null,
		"deliveryCategory":1,
		"deliveryTimeId":null,
		"deliveryTimeNum":72,
		"deliveryTimeType":"1",
		"deliveryTimeTypeList":[
			{
				"defaultFlag":true,
				"deliveryAmt":"39.16",
				"deliveryTimeNum":72,
				"deliveryTimeType":"1",
				"deliveryTimeTypeName":"标准交期"
			}
		],
		"deliveryTimeTypeName":"标准交期",
		"discountTotal":"0",
		"estimatedPayTime":"20:00",
		"estimatedShippingDate":"2026-12-27 22:00:00",
		"freightDiscountAmt":"0",
		"freightOnlineActualAmt":"0",
		"freightOnlineAmt":"0",
		"materialDeliveryTimeNum":0,
		"originalPayAmount":"39.16",
		"payAmount":"39.16",
		"payTotalAmount":"39.16",
		"processDeliveryTimeNum":0,
		"productCourierWeight":null,
		"productDiscountAmt":"0",
		"quoteType":1,
		"taxAmount":"4.51"
	},
	"retCode":0,
	"retMsg":null
}

curl --url ^"https://www.hq3dp.cn/hq3dp/customer/coupon/queryAvailableList^" ^
  -H ^"Accept-Language: en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7^" ^
  -H ^"Cache-Control: no-cache^" ^
  -H ^"Connection: keep-alive^" ^
  -b ^"localToken=JKVnnsjPMUPh92xcQjsC8rz5B1Fb0kWvdNq+OMURGaal/N0QEppIY1UrymdwU7j0ZLtv6y9LW19S/q559zuBmdtcW5bDS3Ajpi1KMU1NP3B3Xrm9hjw1mt+OutGCB8zlSWFnKE5PqZGeNuJ9gwGj+e+G9CSwOa02ALhYSG2SKyFd8srnEtgBnMFX7l9uML0GXVcRYmk8DLfSKlt/VX/3tIOiWNruxVfhV0pZD+pyW2ZVEyFeM45wAQCpvJ4Ko918; auth_token=8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"Origin: https://www.hq3dp.cn^" ^
  -H ^"Pragma: no-cache^" ^
  -H ^"Referer: https://www.hq3dp.cn/quote?initDataId=1320821242512543834^" ^
  -H ^"Sec-Fetch-Dest: empty^" ^
  -H ^"Sec-Fetch-Mode: cors^" ^
  -H ^"Sec-Fetch-Site: same-origin^" ^
  -H ^"User-Agent: Mozilla/5.0 ^(Windows NT 10.0; Win64; x64^) AppleWebKit/537.36 ^(KHTML, like Gecko^) Chrome/159.0.0.0 Safari/537.36^" ^
  -H ^"accept: application/json^" ^
  -H ^"authorization: 8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"content-type: application/json^" ^
  -H ^"sec-ch-ua: ^\^"Google Chrome^\^";v=^\^"159^\^", ^\^"Not/A^)Brand^\^";v=^\^"8^\^", ^\^"Chromium^\^";v=^\^"159^\^"^" ^
  -H ^"sec-ch-ua-mobile: ?0^" ^
  -H ^"sec-ch-ua-platform: ^\^"Windows^\^"^" ^
  --data-raw ^"^{^\^"reqChannelCode^\^":^\^"web^\^",^\^"orderList^\^":^[^{^\^"originalPayAmount^\^":^\^"39.16^\^",^\^"freightOnlineAmt^\^":^\^"0^\^"^}^],^\^"usable^\^":null^}^"


  {
	"errInfo":null,
	"result":[
		{
			"couponCategory":1,
			"couponName":"3D打印8.5折优惠券(最高抵扣550元）",
			"couponType":3,
			"couponTypeDesc":"折扣券",
			"discountAmt":null,
			"discountTotalAmount":"5.87",
			"externalCouponId":"251447905792505151488",
			"externalCouponTemplateId":"6783",
			"faceValue":"85",
			"instructionList":null,
			"selected":true,
			"thresholdAmount":"0",
			"unusableReason":null,
			"unusableReasonDesc":null,
			"usable":true,
			"validEndTime":"2027-01-08 23:59:59",
			"validStartTime":"2026-12-09 19:00:41"
		},
		{
			"couponCategory":1,
			"couponName":"3D打印满50减30元优惠券",
			"couponType":2,
			"couponTypeDesc":"满减券",
			"discountAmt":null,
			"discountTotalAmount":null,
			"externalCouponId":"251447905794577137664",
			"externalCouponTemplateId":"6780",
			"faceValue":"30",
			"instructionList":[
				"该券仅限3D打印订单可用",
				"不可用原因：满50.00元可用券，还差10.84元"
			],
			"selected":null,
			"thresholdAmount":"50",
			"unusableReason":1,
			"unusableReasonDesc":"满50.00元可用券，还差10.84元",
			"usable":false,
			"validEndTime":"2027-01-08 23:59:59",
			"validStartTime":"2026-12-09 19:00:42"
		},
		{
			"couponCategory":1,
			"couponName":"3D打印满200减60元优惠券",
			"couponType":2,
			"couponTypeDesc":"满减券",
			"discountAmt":null,
			"discountTotalAmount":null,
			"externalCouponId":"251447905795822845952",
			"externalCouponTemplateId":"6779",
			"faceValue":"60",
			"instructionList":[
				"该券仅限3D打印订单可用",
				"不可用原因：满200.00元可用券，还差160.84元"
			],
			"selected":null,
			"thresholdAmount":"200",
			"unusableReason":1,
			"unusableReasonDesc":"满200.00元可用券，还差160.84元",
			"usable":false,
			"validEndTime":"2027-01-08 23:59:59",
			"validStartTime":"2026-12-09 19:00:42"
		}
	],
	"retCode":0,
	"retMsg":null
}

curl --url ^"https://www.hq3dp.cn/hq3dp/customer/calcPrice/getPrice^" ^
  -H ^"Accept-Language: en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7^" ^
  -H ^"Cache-Control: no-cache^" ^
  -H ^"Connection: keep-alive^" ^
  -b ^"localToken=JKVnnsjPMUPh92xcQjsC8rz5B1Fb0kWvdNq+OMURGaal/N0QEppIY1UrymdwU7j0ZLtv6y9LW19S/q559zuBmdtcW5bDS3Ajpi1KMU1NP3B3Xrm9hjw1mt+OutGCB8zlSWFnKE5PqZGeNuJ9gwGj+e+G9CSwOa02ALhYSG2SKyFd8srnEtgBnMFX7l9uML0GXVcRYmk8DLfSKlt/VX/3tIOiWNruxVfhV0pZD+pyW2ZVEyFeM45wAQCpvJ4Ko918; auth_token=8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"Origin: https://www.hq3dp.cn^" ^
  -H ^"Pragma: no-cache^" ^
  -H ^"Referer: https://www.hq3dp.cn/quote?initDataId=1320821242512543834^" ^
  -H ^"Sec-Fetch-Dest: empty^" ^
  -H ^"Sec-Fetch-Mode: cors^" ^
  -H ^"Sec-Fetch-Site: same-origin^" ^
  -H ^"User-Agent: Mozilla/5.0 ^(Windows NT 10.0; Win64; x64^) AppleWebKit/537.36 ^(KHTML, like Gecko^) Chrome/159.0.0.0 Safari/537.36^" ^
  -H ^"accept: application/json^" ^
  -H ^"authorization: 8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"content-type: application/json^" ^
  -H ^"sec-ch-ua: ^\^"Google Chrome^\^";v=^\^"159^\^", ^\^"Not/A^)Brand^\^";v=^\^"8^\^", ^\^"Chromium^\^";v=^\^"159^\^"^" ^
  -H ^"sec-ch-ua-mobile: ?0^" ^
  -H ^"sec-ch-ua-platform: ^\^"Windows^\^"^" ^
  --data-raw ^"^{^\^"reqChannelCode^\^":^\^"web^\^",^\^"calcPriceSceneCode^\^":^\^"offerPrice^\^",^\^"bizModuleType^\^":1,^\^"calcItemList^\^":^[^{^\^"orderItemId^\^":1798108457918002,^\^"quantity^\^":1,^\^"productName^\^":^\^"Body-1.STL^\^",^\^"productFileId^\^":^\^"dplPNxXzjji16W220CgVIm^\^",^\^"calcProduct^\^":^{^\^"materialId^\^":^\^"1301241140376248401^\^",^\^"materialColorId^\^":^\^"1301241140619517954^\^",^\^"materialColor^\^":^\^"^ ^ ^\^",^\^"productWidth^\^":^\^"9.76^\^",^\^"productLength^\^":^\^"15.69^\^",^\^"productHeight^\^":^\^"3.48^\^",^\^"productVolume^\^":^\^"83.24^\^",^\^"productSurfaceArea^\^":^\^"621.98^\^",^\^"calcProductParamList^\^":^[^{^\^"id^\^":^\^"1287530180092362831^\^",^\^"processId^\^":^\^"3^\^",^\^"processCode^\^":^\^"^\^",^\^"propertyTypeCode^\^":^\^"^\^",^\^"propertyValueCode^\^":^\^"^\^",^\^"propertyValueName^\^":^\^"^ ^ -^ ^ ^\^",^\^"processOptionId^\^":^\^"1287530180092362831^\^",^\^"processPropertyId^\^":^\^"1287530180100751404^\^",^\^"parentId^\^":^\^"1287530180092362831^\^",^\^"processVersion^\^":1,^\^"parentType^\^":1,^\^"propertyTypeName^\^":^\^"^ ^ ^\^",^\^"value^\^":^\^"^\^"^}^]^}^}^],^\^"deliveryTimeType^\^":^\^"1^\^",^\^"couponList^\^":^[^{^\^"externalCouponId^\^":^\^"251447905792505151488^\^",^\^"couponCategory^\^":1^}^]^}^"

  {
	"errInfo":null,
	"result":{
		"calcPriceItemList":[
			{
				"deliveryCategory":1,
				"deliveryTimeId":"1320437523406655493",
				"deliveryTimeNum":72,
				"deliveryTimeType":"1",
				"feeList":[
					{
						"feeAmount":"39.156096",
						"feeDetailList":null,
						"feeName":"材料费",
						"feeType":1,
						"promotionDesc":null
					},
					{
						"feeAmount":"0",
						"feeDetailList":null,
						"feeName":"工程费",
						"feeType":3,
						"promotionDesc":"平台限时全免"
					},
					{
						"feeAmount":"0",
						"feeDetailList":[
							{
								"feeAmount":"0",
								"feeDetailType":1,
								"feeName":"打磨"
							}
						],
						"feeName":"表面处理费",
						"feeType":2,
						"promotionDesc":null
					}
				],
				"orderItemId":"1798108457918002",
				"productAmount":"39.16",
				"productUnitPrice":"39.16",
				"productVolumeWeight":null,
				"productWeight":"93.2288",
				"productionType":1,
				"productionTypeList":[
					{
						"feeAmt":"39.16",
						"productionType":1,
						"productionTypeName":"样品"
					},
					{
						"feeAmt":"37.29152",
						"productionType":2,
						"productionTypeName":"批量"
					}
				],
				"productionTypeName":"样品",
				"quantity":1,
				"quoteType":1,
				"surfaceList":[
					"打磨-粗磨"
				]
			}
		],
		"cartonWeight":null,
		"couponVoList":null,
		"deliveryCategory":1,
		"deliveryTimeId":null,
		"deliveryTimeNum":72,
		"deliveryTimeType":"1",
		"deliveryTimeTypeList":[
			{
				"defaultFlag":true,
				"deliveryAmt":"39.16",
				"deliveryTimeNum":72,
				"deliveryTimeType":"1",
				"deliveryTimeTypeName":"标准交期"
			}
		],
		"deliveryTimeTypeName":"标准交期",
		"discountTotal":"5.87",
		"estimatedPayTime":"20:00",
		"estimatedShippingDate":"2026-12-27 22:00:00",
		"freightDiscountAmt":"0",
		"freightOnlineActualAmt":"0",
		"freightOnlineAmt":"0",
		"materialDeliveryTimeNum":0,
		"originalPayAmount":"39.16",
		"payAmount":"33.29",
		"payTotalAmount":"33.29",
		"processDeliveryTimeNum":0,
		"productCourierWeight":null,
		"productDiscountAmt":"5.87",
		"quoteType":1,
		"taxAmount":"3.83"
	},
	"retCode":0,
	"retMsg":null
}

curl --url ^"https://www.hq3dp.cn/hq3dp/customer/coupon/queryAvailableList^" ^
  -H ^"Accept-Language: en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7^" ^
  -H ^"Cache-Control: no-cache^" ^
  -H ^"Connection: keep-alive^" ^
  -b ^"localToken=JKVnnsjPMUPh92xcQjsC8rz5B1Fb0kWvdNq+OMURGaal/N0QEppIY1UrymdwU7j0ZLtv6y9LW19S/q559zuBmdtcW5bDS3Ajpi1KMU1NP3B3Xrm9hjw1mt+OutGCB8zlSWFnKE5PqZGeNuJ9gwGj+e+G9CSwOa02ALhYSG2SKyFd8srnEtgBnMFX7l9uML0GXVcRYmk8DLfSKlt/VX/3tIOiWNruxVfhV0pZD+pyW2ZVEyFeM45wAQCpvJ4Ko918; auth_token=8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"Origin: https://www.hq3dp.cn^" ^
  -H ^"Pragma: no-cache^" ^
  -H ^"Referer: https://www.hq3dp.cn/quote?initDataId=1320821242512543834^" ^
  -H ^"Sec-Fetch-Dest: empty^" ^
  -H ^"Sec-Fetch-Mode: cors^" ^
  -H ^"Sec-Fetch-Site: same-origin^" ^
  -H ^"User-Agent: Mozilla/5.0 ^(Windows NT 10.0; Win64; x64^) AppleWebKit/537.36 ^(KHTML, like Gecko^) Chrome/159.0.0.0 Safari/537.36^" ^
  -H ^"accept: application/json^" ^
  -H ^"authorization: 8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"content-type: application/json^" ^
  -H ^"sec-ch-ua: ^\^"Google Chrome^\^";v=^\^"159^\^", ^\^"Not/A^)Brand^\^";v=^\^"8^\^", ^\^"Chromium^\^";v=^\^"159^\^"^" ^
  -H ^"sec-ch-ua-mobile: ?0^" ^
  -H ^"sec-ch-ua-platform: ^\^"Windows^\^"^" ^
  --data-raw ^"^{^\^"reqChannelCode^\^":^\^"web^\^",^\^"orderList^\^":^[^{^\^"originalPayAmount^\^":^\^"39.16^\^",^\^"freightOnlineAmt^\^":^\^"0^\^"^}^],^\^"usable^\^":null^}^"

{
	"errInfo":null,
	"result":[
		{
			"couponCategory":1,
			"couponName":"3D打印8.5折优惠券(最高抵扣550元）",
			"couponType":3,
			"couponTypeDesc":"折扣券",
			"discountAmt":null,
			"discountTotalAmount":"5.87",
			"externalCouponId":"251447905792505151488",
			"externalCouponTemplateId":"6783",
			"faceValue":"85",
			"instructionList":null,
			"selected":true,
			"thresholdAmount":"0",
			"unusableReason":null,
			"unusableReasonDesc":null,
			"usable":true,
			"validEndTime":"2027-01-08 23:59:59",
			"validStartTime":"2026-12-09 19:00:41"
		},
		{
			"couponCategory":1,
			"couponName":"3D打印满50减30元优惠券",
			"couponType":2,
			"couponTypeDesc":"满减券",
			"discountAmt":null,
			"discountTotalAmount":null,
			"externalCouponId":"251447905794577137664",
			"externalCouponTemplateId":"6780",
			"faceValue":"30",
			"instructionList":[
				"该券仅限3D打印订单可用",
				"不可用原因：满50.00元可用券，还差10.84元"
			],
			"selected":null,
			"thresholdAmount":"50",
			"unusableReason":1,
			"unusableReasonDesc":"满50.00元可用券，还差10.84元",
			"usable":false,
			"validEndTime":"2027-01-08 23:59:59",
			"validStartTime":"2026-12-09 19:00:42"
		},
		{
			"couponCategory":1,
			"couponName":"3D打印满200减60元优惠券",
			"couponType":2,
			"couponTypeDesc":"满减券",
			"discountAmt":null,
			"discountTotalAmount":null,
			"externalCouponId":"251447905795822845952",
			"externalCouponTemplateId":"6779",
			"faceValue":"60",
			"instructionList":[
				"该券仅限3D打印订单可用",
				"不可用原因：满200.00元可用券，还差160.84元"
			],
			"selected":null,
			"thresholdAmount":"200",
			"unusableReason":1,
			"unusableReasonDesc":"满200.00元可用券，还差160.84元",
			"usable":false,
			"validEndTime":"2027-01-08 23:59:59",
			"validStartTime":"2026-12-09 19:00:42"
		}
	],
	"retCode":0,
	"retMsg":null
}

fetch("https://www.hq3dp.cn/hq3dp/customer/hqsafe/file/getFileUrl?fileId=dplPNxXzjji16W220CgVIm", {
  "headers": {
    "accept": "*/*",
    "accept-language": "en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7",
    "authorization": "8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309",
    "cache-control": "no-cache",
    "pragma": "no-cache"
  },
  "referrer": "https://www.hq3dp.cn/quote?initDataId=1320821242512543834",
  "body": null,
  "method": "GET",
  "mode": "cors",
  "credentials": "include"
});

{
	"errInfo":null,
	"result":{
		"bizModuleType":1,
		"cTime":"2026-12-24 18:34:18",
		"currentSysTime":"2026-12-24 18:35:02",
		"fileId":"dplPNxXzjji16W220CgVIm",
		"fileName":"Body-1.STL",
		"hqId":"6215935",
		"id":"1320821807799865362",
		"previewerImageId":"cBzss020Vcf0GK7YsgPszc",
		"previewerImageUrl":"https://file1.huaqiu.com/web3/M00/83/E0/wKgzfmsqSeKAC0PfAAEo4zc5WpY197.png",
		"previewerTaskId":"ab36bd7e-e1f2-4bd3-bce4-06c7dc97f699",
		"productHeight":"3.48",
		"productLength":"15.69",
		"productSurfaceArea":"621.98",
		"productVolume":"83.24",
		"productWidth":"9.76",
		"uTime":"2026-12-24 18:34:56"
	},
	"retCode":0,
	"retMsg":null
}

curl --url ^"https://www.hq3dp.cn/hq3dp/customer/coupon/queryAvailableList^" ^
  -H ^"Accept-Language: en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7^" ^
  -H ^"Cache-Control: no-cache^" ^
  -H ^"Connection: keep-alive^" ^
  -b ^"localToken=JKVnnsjPMUPh92xcQjsC8rz5B1Fb0kWvdNq+OMURGaal/N0QEppIY1UrymdwU7j0ZLtv6y9LW19S/q559zuBmdtcW5bDS3Ajpi1KMU1NP3B3Xrm9hjw1mt+OutGCB8zlSWFnKE5PqZGeNuJ9gwGj+e+G9CSwOa02ALhYSG2SKyFd8srnEtgBnMFX7l9uML0GXVcRYmk8DLfSKlt/VX/3tIOiWNruxVfhV0pZD+pyW2ZVEyFeM45wAQCpvJ4Ko918; auth_token=8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"Origin: https://www.hq3dp.cn^" ^
  -H ^"Pragma: no-cache^" ^
  -H ^"Referer: https://www.hq3dp.cn/quote?initDataId=1320821242512543834^" ^
  -H ^"Sec-Fetch-Dest: empty^" ^
  -H ^"Sec-Fetch-Mode: cors^" ^
  -H ^"Sec-Fetch-Site: same-origin^" ^
  -H ^"User-Agent: Mozilla/5.0 ^(Windows NT 10.0; Win64; x64^) AppleWebKit/537.36 ^(KHTML, like Gecko^) Chrome/159.0.0.0 Safari/537.36^" ^
  -H ^"accept: application/json^" ^
  -H ^"authorization: 8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"content-type: application/json^" ^
  -H ^"sec-ch-ua: ^\^"Google Chrome^\^";v=^\^"159^\^", ^\^"Not/A^)Brand^\^";v=^\^"8^\^", ^\^"Chromium^\^";v=^\^"159^\^"^" ^
  -H ^"sec-ch-ua-mobile: ?0^" ^
  -H ^"sec-ch-ua-platform: ^\^"Windows^\^"^" ^
  --data-raw ^"^{^\^"reqChannelCode^\^":^\^"web^\^",^\^"orderList^\^":^[^{^\^"originalPayAmount^\^":^\^"39.16^\^",^\^"freightOnlineAmt^\^":^\^"0^\^"^}^],^\^"usable^\^":null^}^"

  {
	"errInfo":null,
	"result":[
		{
			"couponCategory":1,
			"couponName":"3D打印8.5折优惠券(最高抵扣550元）",
			"couponType":3,
			"couponTypeDesc":"折扣券",
			"discountAmt":null,
			"discountTotalAmount":"5.87",
			"externalCouponId":"251447905792505151488",
			"externalCouponTemplateId":"6783",
			"faceValue":"85",
			"instructionList":null,
			"selected":true,
			"thresholdAmount":"0",
			"unusableReason":null,
			"unusableReasonDesc":null,
			"usable":true,
			"validEndTime":"2027-01-08 23:59:59",
			"validStartTime":"2026-12-09 19:00:41"
		},
		{
			"couponCategory":1,
			"couponName":"3D打印满50减30元优惠券",
			"couponType":2,
			"couponTypeDesc":"满减券",
			"discountAmt":null,
			"discountTotalAmount":null,
			"externalCouponId":"251447905794577137664",
			"externalCouponTemplateId":"6780",
			"faceValue":"30",
			"instructionList":[
				"该券仅限3D打印订单可用",
				"不可用原因：满50.00元可用券，还差10.84元"
			],
			"selected":null,
			"thresholdAmount":"50",
			"unusableReason":1,
			"unusableReasonDesc":"满50.00元可用券，还差10.84元",
			"usable":false,
			"validEndTime":"2027-01-08 23:59:59",
			"validStartTime":"2026-12-09 19:00:42"
		},
		{
			"couponCategory":1,
			"couponName":"3D打印满200减60元优惠券",
			"couponType":2,
			"couponTypeDesc":"满减券",
			"discountAmt":null,
			"discountTotalAmount":null,
			"externalCouponId":"251447905795822845952",
			"externalCouponTemplateId":"6779",
			"faceValue":"60",
			"instructionList":[
				"该券仅限3D打印订单可用",
				"不可用原因：满200.00元可用券，还差160.84元"
			],
			"selected":null,
			"thresholdAmount":"200",
			"unusableReason":1,
			"unusableReasonDesc":"满200.00元可用券，还差160.84元",
			"usable":false,
			"validEndTime":"2027-01-08 23:59:59",
			"validStartTime":"2026-12-09 19:00:42"
		}
	],
	"retCode":0,
	"retMsg":null
}

curl --url ^"https://www.hq3dp.cn/hq3dp/customer/file/updateParse?fileId=aSGSpLe7fj8lz0xtVbd4K0^" ^
  -H ^"Accept: */*^" ^
  -H ^"Accept-Language: en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7^" ^
  -H ^"Cache-Control: no-cache^" ^
  -H ^"Connection: keep-alive^" ^
  -b ^"localToken=JKVnnsjPMUPh92xcQjsC8rz5B1Fb0kWvdNq+OMURGaal/N0QEppIY1UrymdwU7j0ZLtv6y9LW19S/q559zuBmdtcW5bDS3Ajpi1KMU1NP3B3Xrm9hjw1mt+OutGCB8zlSWFnKE5PqZGeNuJ9gwGj+e+G9CSwOa02ALhYSG2SKyFd8srnEtgBnMFX7l9uML0GXVcRYmk8DLfSKlt/VX/3tIOiWNruxVfhV0pZD+pyW2ZVEyFeM45wAQCpvJ4Ko918; auth_token=8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"Pragma: no-cache^" ^
  -H ^"Referer: https://www.hq3dp.cn/quote?initDataId=1320821242512543834^" ^
  -H ^"Sec-Fetch-Dest: empty^" ^
  -H ^"Sec-Fetch-Mode: cors^" ^
  -H ^"Sec-Fetch-Site: same-origin^" ^
  -H ^"User-Agent: Mozilla/5.0 ^(Windows NT 10.0; Win64; x64^) AppleWebKit/537.36 ^(KHTML, like Gecko^) Chrome/159.0.0.0 Safari/537.36^" ^
  -H ^"authorization: 8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"sec-ch-ua: ^\^"Google Chrome^\^";v=^\^"159^\^", ^\^"Not/A^)Brand^\^";v=^\^"8^\^", ^\^"Chromium^\^";v=^\^"159^\^"^" ^
  -H ^"sec-ch-ua-mobile: ?0^" ^
  -H ^"sec-ch-ua-platform: ^\^"Windows^\^"^"

  {
	"errInfo":null,
	"result":{
		"bizModuleType":1,
		"cTime":"2026-12-24 18:35:06",
		"currentSysTime":"2026-12-24 18:35:57",
		"fileId":"aSGSpLe7fj8lz0xtVbd4K0",
		"fileName":"Body-2.STL",
		"hqId":"6215935",
		"id":"1320822010447663169",
		"previewerImageId":"ayQZ3T1nVdI0OyVPrY4NMr",
		"previewerImageUrl":null,
		"previewerTaskId":"905ff69a-db9d-418c-9e21-167e7a5e8c27",
		"productHeight":"3.48",
		"productLength":"15.69",
		"productSurfaceArea":"621.98",
		"productVolume":"83.24",
		"productWidth":"9.76",
		"uTime":"2026-12-24 18:35:57"
	},
	"retCode":0,
	"retMsg":null
}

curl --url ^"https://www.hq3dp.cn/hq3dp/customer/calcPrice/getParamTemplate^" ^
  -H ^"Accept-Language: en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7^" ^
  -H ^"Cache-Control: no-cache^" ^
  -H ^"Connection: keep-alive^" ^
  -b ^"localToken=JKVnnsjPMUPh92xcQjsC8rz5B1Fb0kWvdNq+OMURGaal/N0QEppIY1UrymdwU7j0ZLtv6y9LW19S/q559zuBmdtcW5bDS3Ajpi1KMU1NP3B3Xrm9hjw1mt+OutGCB8zlSWFnKE5PqZGeNuJ9gwGj+e+G9CSwOa02ALhYSG2SKyFd8srnEtgBnMFX7l9uML0GXVcRYmk8DLfSKlt/VX/3tIOiWNruxVfhV0pZD+pyW2ZVEyFeM45wAQCpvJ4Ko918; auth_token=8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"Origin: https://www.hq3dp.cn^" ^
  -H ^"Pragma: no-cache^" ^
  -H ^"Referer: https://www.hq3dp.cn/quote?initDataId=1320821242512543834^" ^
  -H ^"Sec-Fetch-Dest: empty^" ^
  -H ^"Sec-Fetch-Mode: cors^" ^
  -H ^"Sec-Fetch-Site: same-origin^" ^
  -H ^"User-Agent: Mozilla/5.0 ^(Windows NT 10.0; Win64; x64^) AppleWebKit/537.36 ^(KHTML, like Gecko^) Chrome/159.0.0.0 Safari/537.36^" ^
  -H ^"accept: application/json^" ^
  -H ^"authorization: 8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"content-type: application/json^" ^
  -H ^"sec-ch-ua: ^\^"Google Chrome^\^";v=^\^"159^\^", ^\^"Not/A^)Brand^\^";v=^\^"8^\^", ^\^"Chromium^\^";v=^\^"159^\^"^" ^
  -H ^"sec-ch-ua-mobile: ?0^" ^
  -H ^"sec-ch-ua-platform: ^\^"Windows^\^"^" ^
  --data-raw ^"^{^\^"reqChannelCode^\^":^\^"web^\^",^\^"bizModuleType^\^":1^}^"

  {
	"errInfo":null,
	"result":{
		"materialColor":"白色",
		"materialColorId":"1301241140619517954",
		"materialId":"1301241140376248401",
		"materialName":"HQ 9660",
		"materialTypeCode":"sz",
		"materialTypeId":"1287384326534602759",
		"materialTypeName":"树脂",
		"materialVersion":8,
		"orderItemQtyLimit":5000,
		"orderLimitDescription":null,
		"overDailyOrderWeightFlag":0,
		"processList":[
			{
				"defaultOptionId":"1287530180092362831",
				"defaultPropertyId":"1287530180100751404",
				"processId":"3",
				"processName":"打磨",
				"valueDesc":"打磨-粗磨"
			}
		]
	},
	"retCode":0,
	"retMsg":null
}

#### CNC
curl --url ^"https://www.hqcncx.cn/hqcnc/customer/upload/file^" ^
  -H ^"Accept: */*^" ^
  -H ^"Accept-Language: en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7^" ^
  -H ^"Cache-Control: no-cache^" ^
  -H ^"Connection: keep-alive^" ^
  -H ^"Content-Type: multipart/form-data; boundary=----WebKitFormBoundary9tDTZSX1WlIXhf0P^" ^
  -b ^"localToken=wLlsvasfZ8mz7lsoR8V0ZCmqQpB4hFChcI1RyNVL/E4vdw5DM/p+Fo8Lkl6n9YBUSRfj3K7ogEPhxNJ9G0uv4C2xq8Lm2ryzRr/CAyHMGm+Y9j+sShBLAHPKyr2v6bTvOQ5CqLQL+DWeGWa1L9OhkFZ497NBFZK3wE7fBtdDPITmsp0ndTl8Oh1Lx4rZMp3ZC7QUMq1vwXRS0f2QAGSxB+AvBQtpsrEOc/3yaQBM8HSseq/dXuC9fdEE/Nh+EwdA; auth_token=8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309; sajssdk_2015_cross_new_user=1; sensorsdata2015jssdkcross=^%^7B^%^22distinct_id^%^22^%^3A^%^226215935^%^22^%^2C^%^22first_id^%^22^%^3A^%^221a2a7a828877d8-01e2b67741870ee-26071051-2073600-1a2a7a8288817a7^%^22^%^2C^%^22props^%^22^%^3A^%^7B^%^22^%^24latest_traffic_source_type^%^22^%^3A^%^22^%^E5^%^BC^%^95^%^E8^%^8D^%^90^%^E6^%^B5^%^81^%^E9^%^87^%^8F^%^22^%^2C^%^22^%^24latest_search_keyword^%^22^%^3A^%^22^%^E6^%^9C^%^AA^%^E5^%^8F^%^96^%^E5^%^88^%^B0^%^E5^%^80^%^BC^%^22^%^2C^%^22^%^24latest_referrer^%^22^%^3A^%^22https^%^3A^%^2F^%^2Fwww.hq3dp.cn^%^2F^%^22^%^7D^%^2C^%^22identities^%^22^%^3A^%^22eyIkaWRlbnRpdHlfY29va2llX2lkIjoiMWEyYTdhODI4ODc3ZDgtMDFlMmI2Nzc0MTg3MGVlLTI2MDcxMDUxLTIwNzM2MDAtMWEyYTdhODI4ODgxN2E3IiwiJGlkZW50aXR5X2xvZ2luX2lkIjoiNjIxNTkzNSJ9^%^22^%^2C^%^22history_login_id^%^22^%^3A^%^7B^%^22name^%^22^%^3A^%^22^%^24identity_login_id^%^22^%^2C^%^22value^%^22^%^3A^%^226215935^%^22^%^7D^%^7D^" ^
  -H ^"Origin: https://www.hqcncx.cn^" ^
  -H ^"Pragma: no-cache^" ^
  -H ^"Referer: https://www.hqcncx.cn/quote^" ^
  -H ^"Sec-Fetch-Dest: empty^" ^
  -H ^"Sec-Fetch-Mode: cors^" ^
  -H ^"Sec-Fetch-Site: same-origin^" ^
  -H ^"User-Agent: Mozilla/5.0 ^(Windows NT 10.0; Win64; x64^) AppleWebKit/537.36 ^(KHTML, like Gecko^) Chrome/159.0.0.0 Safari/537.36^" ^
  -H ^"authorization: 8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"sec-ch-ua: ^\^"Google Chrome^\^";v=^\^"159^\^", ^\^"Not/A^)Brand^\^";v=^\^"8^\^", ^\^"Chromium^\^";v=^\^"159^\^"^" ^
  -H ^"sec-ch-ua-mobile: ?0^" ^
  -H ^"sec-ch-ua-platform: ^\^"Windows^\^"^" ^
  --data-raw ^"------WebKitFormBoundary9tDTZSX1WlIXhf0P^

Content-Disposition: form-data; name=^\^"file^\^"; filename=^\^"complex_hierarchy-simple.step^\^"^

Content-Type: application/octet-stream^

^

^

------WebKitFormBoundary9tDTZSX1WlIXhf0P^

Content-Disposition: form-data; name=^\^"fileBizType^\^"^

^

cust_3D_model^

------WebKitFormBoundary9tDTZSX1WlIXhf0P^

Content-Disposition: form-data; name=^\^"bizModuleType^\^"^

^

2^

------WebKitFormBoundary9tDTZSX1WlIXhf0P--^

^"

{
	"errInfo":null,
	"result":{
		"fileId":"cDZudG6vnnoGGw1xUDNZSU",
		"fileName":"wKgzFGss-YGALvlvAAQcBlZg39c48.wKgzFGss-YGALvlvAAQcBlZg39c48.step",
		"fileSize":"269318",
		"fileUrl":null,
		"originalFileName":"complex_hierarchy-simple.step"
	},
	"retCode":0,
	"retMsg":null
}

curl --url ^"https://www.hqcncx.cn/hqcnc/customer/calcPrice/getParamTemplate^" ^
  -H ^"Accept-Language: en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7^" ^
  -H ^"Cache-Control: no-cache^" ^
  -H ^"Connection: keep-alive^" ^
  -b ^"localToken=wLlsvasfZ8mz7lsoR8V0ZCmqQpB4hFChcI1RyNVL/E4vdw5DM/p+Fo8Lkl6n9YBUSRfj3K7ogEPhxNJ9G0uv4C2xq8Lm2ryzRr/CAyHMGm+Y9j+sShBLAHPKyr2v6bTvOQ5CqLQL+DWeGWa1L9OhkFZ497NBFZK3wE7fBtdDPITmsp0ndTl8Oh1Lx4rZMp3ZC7QUMq1vwXRS0f2QAGSxB+AvBQtpsrEOc/3yaQBM8HSseq/dXuC9fdEE/Nh+EwdA; auth_token=8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309; sajssdk_2015_cross_new_user=1; sensorsdata2015jssdkcross=^%^7B^%^22distinct_id^%^22^%^3A^%^226215935^%^22^%^2C^%^22first_id^%^22^%^3A^%^221a2a7a828877d8-01e2b67741870ee-26071051-2073600-1a2a7a8288817a7^%^22^%^2C^%^22props^%^22^%^3A^%^7B^%^22^%^24latest_traffic_source_type^%^22^%^3A^%^22^%^E5^%^BC^%^95^%^E8^%^8D^%^90^%^E6^%^B5^%^81^%^E9^%^87^%^8F^%^22^%^2C^%^22^%^24latest_search_keyword^%^22^%^3A^%^22^%^E6^%^9C^%^AA^%^E5^%^8F^%^96^%^E5^%^88^%^B0^%^E5^%^80^%^BC^%^22^%^2C^%^22^%^24latest_referrer^%^22^%^3A^%^22https^%^3A^%^2F^%^2Fwww.hq3dp.cn^%^2F^%^22^%^7D^%^2C^%^22identities^%^22^%^3A^%^22eyIkaWRlbnRpdHlfY29va2llX2lkIjoiMWEyYTdhODI4ODc3ZDgtMDFlMmI2Nzc0MTg3MGVlLTI2MDcxMDUxLTIwNzM2MDAtMWEyYTdhODI4ODgxN2E3IiwiJGlkZW50aXR5X2xvZ2luX2lkIjoiNjIxNTkzNSJ9^%^22^%^2C^%^22history_login_id^%^22^%^3A^%^7B^%^22name^%^22^%^3A^%^22^%^24identity_login_id^%^22^%^2C^%^22value^%^22^%^3A^%^226215935^%^22^%^7D^%^7D^" ^
  -H ^"Origin: https://www.hqcncx.cn^" ^
  -H ^"Pragma: no-cache^" ^
  -H ^"Referer: https://www.hqcncx.cn/quote^" ^
  -H ^"Sec-Fetch-Dest: empty^" ^
  -H ^"Sec-Fetch-Mode: cors^" ^
  -H ^"Sec-Fetch-Site: same-origin^" ^
  -H ^"User-Agent: Mozilla/5.0 ^(Windows NT 10.0; Win64; x64^) AppleWebKit/537.36 ^(KHTML, like Gecko^) Chrome/159.0.0.0 Safari/537.36^" ^
  -H ^"accept: application/json^" ^
  -H ^"authorization: 8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309^" ^
  -H ^"content-type: application/json^" ^
  -H ^"sec-ch-ua: ^\^"Google Chrome^\^";v=^\^"159^\^", ^\^"Not/A^)Brand^\^";v=^\^"8^\^", ^\^"Chromium^\^";v=^\^"159^\^"^" ^
  -H ^"sec-ch-ua-mobile: ?0^" ^
  -H ^"sec-ch-ua-platform: ^\^"Windows^\^"^" ^
  --data-raw ^"^{^\^"reqChannelCode^\^":^\^"web^\^",^\^"bizModuleType^\^":2^}^"



  {
	"errInfo":null,
	"result":{
		"materialColor":null,
		"materialColorId":null,
		"materialId":"1310661609361768490",
		"materialName":"铝合金6061",
		"materialTypeCode":"LHJ",
		"materialTypeId":"1310533117534011395",
		"materialTypeName":"铝合金",
		"materialVersion":7,
		"orderItemQtyLimit":2000,
		"orderLimitDescription":"产能限制",
		"overDailyOrderWeightFlag":0,
		"processList":[
			{
				"defaultOptionId":null,
				"defaultPropertyId":null,
				"processId":"1310557079622123603",
				"processName":"喷砂",
				"valueDesc":null
			}
		],
		"roughnessId":"1312151793102225495",
		"roughnessValue":"Ra3.2",
		"toleranceId":"1310777603379953691",
		"toleranceValue":"GB/T 1804-2000 M级"
	},
	"retCode":0,
	"retMsg":null
}

fetch("https://www.hqcncx.cn/hqcnc/customer/file/queryPage", {
  "headers": {
    "accept": "application/json",
    "accept-language": "en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7",
    "authorization": "8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309",
    "cache-control": "no-cache",
    "content-type": "application/json",
    "pragma": "no-cache"
  },
  "referrer": "https://www.hqcncx.cn/quote",
  "body": "{\"reqChannelCode\":\"web\",\"bizModuleType\":2,\"counted\":true,\"pageNum\":1,\"pageSize\":10}",
  "method": "POST",
  "mode": "cors",
  "credentials": "include"
});
{
	"errInfo":null,
	"page":{
		"counted":true,
		"pageNum":1,
		"pageSize":10,
		"pages":1,
		"total":4
	},
	"result":[
		{
			"bizModuleType":2,
			"cTime":"2026-12-24 18:53:39",
			"currentSysTime":"2026-12-24 18:54:10",
			"fileId":"cDZudG6vnnoGGw1xUDNZSU",
			"fileName":"complex_hierarchy-simple.step",
			"hqId":"6215935",
			"id":"1320826677705580641",
			"previewerImageId":"",
			"previewerImageUrl":"",
			"previewerTaskId":"aba8de29-df4d-4fea-a26e-1a7d3b5bdf64",
			"productHeight":"0",
			"productLength":"0",
			"productSurfaceArea":"0",
			"productVolume":"0",
			"productWidth":"0",
			"uTime":"2026-12-24 18:53:40"
		},
		{
			"bizModuleType":2,
			"cTime":"2026-12-24 18:52:49",
			"currentSysTime":"2026-12-24 18:54:10",
			"fileId":"dx7ZpLETVp6WROkWlL-dgJ",
			"fileName":"complex_hierarchy-simple.step",
			"hqId":"6215935",
			"id":"1320826467281543195",
			"previewerImageId":"",
			"previewerImageUrl":"",
			"previewerTaskId":"91124bec-15e7-4881-a79d-d89a12f72fb4",
			"productHeight":"0",
			"productLength":"0",
			"productSurfaceArea":"0",
			"productVolume":"0",
			"productWidth":"0",
			"uTime":"2026-12-24 18:52:50"
		},
		{
			"bizModuleType":2,
			"cTime":"2026-12-24 18:49:49",
			"currentSysTime":"2026-12-24 18:54:10",
			"fileId":"c4xKHa5czej0qxVisEyn7H",
			"fileName":"complex_hierarchy.step",
			"hqId":"6215935",
			"id":"1320825713477034062",
			"previewerImageId":"cSwKceWqvp-jzRTjVx7Ue8",
			"previewerImageUrl":"https://file1.huaqiu.com/web3/M00/84/CF/wKgzfmss-NWAEqMMAAH60gAlHdI132.png",
			"previewerTaskId":"88adc798-b75e-4eac-92a9-ab6a95977fa5",
			"productHeight":"1.74",
			"productLength":"10.35",
			"productSurfaceArea":"311.45",
			"productVolume":"22.1",
			"productWidth":"9.88",
			"uTime":"2026-12-24 18:49:58"
		},
		{
			"bizModuleType":2,
			"cTime":"2026-12-22 15:41:08",
			"currentSysTime":"2026-12-24 18:54:10",
			"fileId":"csQSF0V3VbelwCS-uLLbiU",
			"fileName":"complex_hierarchy-new.step",
			"hqId":"6215935",
			"id":"1320053453925392397",
			"previewerImageId":"dse5gozJRoxjYP97EiSXQU",
			"previewerImageUrl":"https://file1.huaqiu.com/web3/M00/83/D4/wKgzfmsqKWKAKo-iAAHqzurqIqw747.png",
			"previewerTaskId":"4252460a-4e86-48d5-b0d5-15a427bf0d3d",
			"productHeight":"1.74",
			"productLength":"10.06",
			"productSurfaceArea":"311.52",
			"productVolume":"22.08",
			"productWidth":"8",
			"uTime":"2026-12-22 15:41:18"
		}
	],
	"retCode":0,
	"retMsg":null
}

fetch("https://www.hqcncx.cn/hqcnc/customer/calcPrice/getPrice", {
  "headers": {
    "accept": "application/json",
    "accept-language": "en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7",
    "authorization": "8fd8bcc0-18a6-5c21-ab55-58e1f4f980dc-6b2cf309",
    "cache-control": "no-cache",
    "content-type": "application/json",
    "pragma": "no-cache"
  },
  "referrer": "https://www.hqcncx.cn/quote",
  "body": "{\"reqChannelCode\":\"web\",\"calcPriceSceneCode\":\"offerPrice\",\"bizModuleType\":2,\"calcItemList\":[{\"orderItemId\":1798109619047001,\"quantity\":1,\"productName\":\"complex_hierarchy-simple.step\",\"productFileId\":\"cDZudG6vnnoGGw1xUDNZSU\",\"calcProduct\":{\"materialId\":\"1310661609361768490\",\"toleranceId\":\"1310777603379953691\",\"roughnessId\":\"1312151793102225495\",\"calcProductParamList\":[{\"processId\":\"1310557079622123603\",\"processCode\":\"喷砂\",\"propertyTypeCode\":\"\",\"propertyValueCode\":\"\",\"propertyValueName\":\"\",\"processOptionId\":null,\"processPropertyId\":null,\"parentId\":null,\"optionType\":1,\"processVersion\":1,\"parentType\":1,\"propertyTypeName\":\"\",\"value\":\"\"}]}}],\"deliveryTimeType\":\"1\"}",
  "method": "POST",
  "mode": "cors",
  "credentials": "include"
});
{
	"errInfo":null,
	"result":{
		"calcPriceItemList":[
			{
				"aiQuoteUrl":"/mall/quotes/2a3f2d5afde94c9a949ad8c069f5a646",
				"aiQuoteUrlFull":"https://quote.hqcncx.cn/mall/quotes/2a3f2d5afde94c9a949ad8c069f5a646?delivery=STD",
				"deliveryCategory":1,
				"deliveryTimeId":"1318575251000397873",
				"deliveryTimeNum":144,
				"deliveryTimeType":"1",
				"feeList":[
					{
						"feeAmount":"10.45",
						"feeDetailList":null,
						"feeName":"材料费",
						"feeType":1,
						"promotionDesc":null
					},
					{
						"feeAmount":"39.21",
						"feeDetailList":null,
						"feeName":"加工费",
						"feeType":4,
						"promotionDesc":null
					},
					{
						"feeAmount":"17.78",
						"feeDetailList":null,
						"feeName":"工程费",
						"feeType":3,
						"promotionDesc":null
					},
					{
						"feeAmount":"0",
						"feeDetailList":null,
						"feeName":"装夹费",
						"feeType":5,
						"promotionDesc":null
					},
					{
						"feeAmount":"0.67",
						"feeDetailList":null,
						"feeName":"表面处理费",
						"feeType":2,
						"promotionDesc":null
					}
				],
				"orderItemId":"1798109619047001",
				"productAmount":"76.96",
				"productUnitPrice":"76.96",
				"productVolumeWeight":null,
				"productWeight":null,
				"productionType":1,
				"productionTypeList":[],
				"productionTypeName":"样品",
				"quantity":1,
				"quoteType":1,
				"surfaceList":[
					"喷砂"
				]
			}
		],
		"cartonWeight":null,
		"couponVoList":null,
		"deliveryCategory":1,
		"deliveryTimeId":null,
		"deliveryTimeNum":144,
		"deliveryTimeType":"1",
		"deliveryTimeTypeList":[
			{
				"defaultFlag":true,
				"deliveryAmt":"76.96",
				"deliveryTimeNum":144,
				"deliveryTimeType":"1",
				"deliveryTimeTypeName":"标准交期"
			},
			{
				"defaultFlag":false,
				"deliveryAmt":"218.21",
				"deliveryTimeNum":96,
				"deliveryTimeType":"2",
				"deliveryTimeTypeName":"加急交期"
			}
		],
		"deliveryTimeTypeName":"标准交期",
		"discountTotal":"0",
		"estimatedPayTime":"20:00",
		"estimatedShippingDate":"2026-12-30 22:00:00",
		"freightDiscountAmt":"0",
		"freightOnlineActualAmt":"0",
		"freightOnlineAmt":"0",
		"materialDeliveryTimeNum":24,
		"originalPayAmount":"76.96",
		"payAmount":"76.96",
		"payTotalAmount":"76.96",
		"processDeliveryTimeNum":24,
		"productCourierWeight":null,
		"productDiscountAmt":"0",
		"quoteType":1,
		"taxAmount":"8.85"
	},
	"retCode":0,
	"retMsg":null
}
